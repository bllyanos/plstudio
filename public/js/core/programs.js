import { changeState, make, joinTwo, pFields, versions, pList, pJoin, pBytes, packed, unit, note, asText, doc, moduleDoc, importing, text, N, id, of, num, str, nil, list, tuple, call, method, onResult, field, bin, lambda, pipe, ret, iff, match, print, comment, pLit, pBind, pWild, pCtor, T, tInt, tString, tTuple, letb, letMany, param, fn, spawn, tell, handler, child, supervisor, finishProgram, leadsTo, addressIn } from './nodes.js';
import { repliesAnytime, canUpdate, hasSupervisors, listsTypes, marksFields, methodsInside, setsNextState } from './lexer.js';
import { hasTraits, opensActors, applies, describes, checksMessages, hasPatterns, hasTypes, hasNotes, joinsInPatterns, packsBytes, readsTypes } from './schema.js';
import { functionName } from './naming.js';
import { PROJECT, packageRef } from './packages.js';
import { Bytes, characters, float } from './values.js';

/**
 * The single-file sample programs as syntax trees; project.js has the one with several files. Each builder asks the config which
 * language features exist and expresses the same behaviour with those features.
 * Turning a tree into text is the printer's job, so no syntax lives here.
 */

export const SAMPLES = [
  { id: 'user', label: 'Errors', file: 'user_service' },
  { id: 'fib', label: 'Recursion', file: 'recursion' },
  { id: 'values', label: 'Values', file: 'values' },
  { id: 'data', label: 'Data types', file: 'data_types' },
  { id: 'bytes', label: 'Text and bytes', file: 'text_and_bytes', when: (cfg) => takesListsApart(cfg) && (joinsInPatterns(cfg) || packsBytes(cfg)) },
  { id: 'formats', label: 'JSON', file: 'json_data', when: readsTypes },
  { id: 'pipeline', label: 'Pipeline', file: 'data_pipeline' },
  { id: 'flow', label: 'Control', file: 'control_flow' },
  { id: 'async', label: 'Tasks', file: 'health_check' },
  { id: 'crash', label: 'Crashes', file: 'crashes', when: (cfg) => cfg.concurrency === 'actors' },
  { id: 'docs', label: 'Documentation', file: 'prices' },
  { id: 'project', label: 'Modules', file: 'src/main' },
];
/** The samples that exist in this design. */
export const samplesFor = (cfg) => SAMPLES.filter((s) => s.when?.(cfg) ?? true);
export const sampleOf = (id) => SAMPLES.find((s) => s.id === id) ?? SAMPLES[0];
export const fileName = (sampleId, cfg) => `${sampleOf(sampleId).file}.${cfg.ext}`;

// ---- config-aware helpers -------------------------------------------------
export function helpers(cfg) {
  const optional = (t) => (cfg.nullSafety === 'option' ? T('Option', t) : cfg.nullSafety === 'nullable' ? { ...t, nullable: true } : t);
  const some = (x) => (cfg.nullSafety === 'option' ? call('Some', x) : x);
  const canMutate = cfg.mutability !== 'pure_immutable';
  const owned = cfg.memory === 'ownership';
  const borrowT = (t) => (owned ? { ...t, borrow: true } : t);
  const borrow = (x) => (owned ? N('Borrow', { value: x }) : x);

  /** match / switch / if-else chain over literal cases, plus a default. */
  const branch = (subject, cases, fallback) => {
    if (cfg.matching !== 'if_only') return match(subject, ...cases.map(([v, ...body]) => [pLit(v), ...body]), [pWild(), ...fallback]);
    return cases.reduceRight((otherwise, [v, ...body]) => iff(bin('==', subject, num(v)), body, otherwise), fallback);
  };

  const ok = (x) => (cfg.errors === 'result' ? call('Ok', x) : cfg.errors === 'multi_return' ? tuple(some(x), nil()) : x);
  const fail = (msg) => {
    if (cfg.errors === 'result') return call('Err', str(msg));
    if (cfg.errors === 'exceptions') return N('Throw', { value: call('Error', str(msg)) });
    return tuple(nil(), some(call('Error', str(msg))));
  };
  const fallible = (t) => (cfg.errors === 'result' ? T('Result', t, tString) : cfg.errors === 'multi_return' ? tTuple(optional(t), optional(T('Error'))) : t);

  /** True when the language can repeat statements, and not only call functions on lists. */
  const canLoop = cfg.loops === 'for_in' || (cfg.loops === 'c_for' && canMutate);

  /** The whole numbers from..to, both ends included, however ranges are written here. */
  const range = (from, to) => (cfg.rangeSyntax === 'call'
    ? call('range', num(from), num(to + 1))
    : N('Range', { inclusive: cfg.rangeSyntax === 'inclusive', from: num(from), to: num(cfg.rangeSyntax === 'inclusive' ? to : to + 1) }));

  const counter = (name, from, op, end, body) => N('CFor', { init: letb(name, num(from), tInt, true), cond: bin(op, id(name), end), step: N('Assign', { target: id(name), value: bin('+', id(name), num(1)) }), body });

  /** Calls a list function on a value, as a pipeline or as a method. */
  const send = (value, name, ...args) => (cfg.pipeOp === 'enabled' ? pipe(value, call(name, ...args)) : method(value, name, ...args));

  /** Repeats body for `name` in from..to, in the language's own loop style. `single` is a function that does the same. */
  const countLoop = (name, from, to, body, single) => {
    if (cfg.loops === 'c_for' && canMutate) return counter(name, from, '<=', num(to), body);
    if (canLoop) return N('ForIn', { name, iter: range(from, to), body });
    return send(range(from, to), 'forEach', typeof single === 'string' ? id(single) : single);
  };

  /** Walks a list, optionally with positions. */
  const each = (items, name, body, single) => (canLoop && cfg.loops === 'for_in' ? N('ForIn', { name, iter: items, body }) : send(items, 'forEach', single));
  const eachIndexed = (items, index, name, use) => {
    if (cfg.loops === 'c_for' && canMutate) return counter(index, 0, '<', method(id(items), 'length'), use(id(index), at(id(items), id(index))));
    if (canLoop) return N('ForIn', { index, name, iter: cfg.indexed === 'pair' ? id(items) : call('enumerate', id(items)), body: use(id(index), id(name)) });
    const part = (i) => N('Index', { object: id('pair'), index: num(i) });
    return send(call('enumerate', id(items)), 'forEach', lambda(['pair'], use(part(0), part(1))[0]));
  };

  /** Runs `body`, which leaves, unless `holds` is true. `fails` is the same test the other way round. */
  const leaveUnless = (holds, fails, body) => (cfg.guards === 'none' ? iff(fails, body) : N('Guard', { word: cfg.guards, cond: holds, body }));

  /** One of two values. */
  const choose = (cond, then, otherwise) => (cfg.conditional === 'if_expr' ? iff(cond, [then], [otherwise]) : N('Cond', { cond, then, else: otherwise }));

  /** A list with `body` computed for every item. */
  const collect = (name, iter, body) => (cfg.comprehension === 'none' ? send(iter, 'map', lambda([name], body)) : N('Collect', { name, iter, body }));

  const entry = (body, isAsync = false) => {
    return cfg.entryPoint === 'top' ? body : [fn('main', [], null, body, { vis: 'plain', async: isAsync })];
  };

  const errPresent = (name) => (cfg.nullSafety === 'option' ? method(id(name), 'isSome') : bin('!=', id(name), nil()));
  const unwrapOpt = (x) => (cfg.nullSafety === 'option' ? method(x, 'unwrap') : x);

  /** Puts whatever can fail in a variable, or leaves the function with its error. */
  const attempt = (name, value, type) => {
    if (cfg.errors !== 'multi_return') return [letb(name, cfg.errors === 'result' ? N('Propagate', { value }) : value, type)];
    const raw = cfg.nullSafety === 'option' ? 'found' : name;
    return [letMany([raw, 'err'], value), iff(errPresent('err'), [ret(tuple(nil(), id('err')))]), ...(raw === 'found' ? [letb(name, method(id('found'), 'unwrap'), type)] : [])];
  };

  /** A value that may be missing, or `other`. Without null safety nothing asks for the difference. */
  const ifAny = (value, other) => (cfg.nullSafety === 'option' ? method(value, 'unwrapOr', other) : cfg.nullSafety === 'nullable' ? bin('??', value, other) : value);

  /** What is at a position that surely exists. */
  const at = (items, index) => { const found = N('Index', { object: items, index }); return cfg.indexing === 'optional' && cfg.nullSafety === 'option' ? method(found, 'unwrap') : found; };

  /** What a server answered. Where a call can fail, that has to be dealt with first. */
  const answer = (name, ask) => {
    if (!applies('askResult', cfg) || cfg.askResult === 'crash') return { before: [], value: ask };
    if (cfg.errors === 'result') return { before: [], value: onResult(method(ask, 'unwrap')) };
    return { before: [letMany([name, '_'], ask)], value: unwrapOpt(id(name)) };
  };

  /** Files and network are packages where the standard library is small. */
  const library = (name, ...functions) => {
    if (cfg.stdlib === 'large') return { imports: [], use: call };
    const { node, use } = importing(cfg, packageRef(cfg, PROJECT, name), name, ...functions);
    return { imports: [node], use };
  };

  /** A type with one shape, and its functions where they stand inside of it. */
  const record = (name, fields, { vis = 'pub', ...extra } = {}) => (cfg.dataModel === 'adt' && cfg.productForm !== 'struct'
    ? N('TypeDecl', { kind: 'adt', name, vis, variants: [{ name, fields }], ...extra })
    : N('TypeDecl', { kind: cfg.dataModel === 'class_oop' ? 'class' : 'struct', name, vis, fields, ...(methodsInside(cfg) && { methods: [] }), ...extra }));

  /** What an object calls itself, and how that starts the parameters of its functions. */
  const own = cfg.dataModel === 'class_oop' && cfg.blocks === 'braces' ? 'this' : 'self';
  const selfParam = own === 'self' ? [param('self', null, owned)] : [];
  const methodVis = cfg.dataModel === 'class_oop' ? 'pub' : 'plain';
  /** A function of a type: inside its declaration, or in a block of its own after it. */
  const withMethod = (name, fields, trait, { name: does, ret: gives, body }, extra = {}) => {
    const made = fn(does, selfParam, gives, body, { vis: methodVis, method: true });
    if (methodsInside(cfg)) return [record(name, fields, { ...extra, ...(trait && { traits: [trait] }), methods: [made] })];
    return [record(name, fields, extra), N('ImplDecl', { trait, target: name, methods: [made] })];
  };
  const promise = (name, does, gives) => N('TraitDecl', { name, vis: 'plain', methods: [fn(does, selfParam, gives, null, { vis: methodVis, method: true })] });

  return { record, own, withMethod, promise, attempt, ifAny, at, answer, library, optional, some, canMutate, canLoop, range, send, each, eachIndexed, leaveUnless, choose, collect, owned, borrowT, borrow, branch, ok, fail, fallible, countLoop, entry, errPresent, unwrapOpt };
}

// ---- 1. User & Errors -----------------------------------------------------
function userProgram(cfg) {
  const h = helpers(cfg);
  const tUser = T('User');
  const email = h.optional(tString);
  const oop = cfg.dataModel === 'class_oop';
  const adt = cfg.dataModel === 'adt';
  const makeUser = (ctor, name, mail) => make(ctor, { name: str(name), email: mail ? h.some(str(mail)) : nil() });
  const ada = makeUser(adt ? 'Admin' : 'User', 'Ada', 'ada@example.dev');
  const linus = makeUser(adt ? 'Member' : 'User', 'Linus', null);

  const contactBody = (owner) => {
    const mail = field(id(owner), 'email');
    if (cfg.nullSafety === 'nullable') return [bin('??', mail, str('no email'))];
    if (cfg.nullSafety === 'classic_null') return [iff(bin('!=', mail, nil()), [mail], [str('no email')])];
    if (cfg.matching === 'if_only') return [method(mail, 'unwrapOr', str('no email'))];
    return [match(mail, [pCtor('Some', pBind('email')), id('email')], [pCtor('None'), str('no email')])];
  };

  const decls = [];
  const nullNote = { option: 'An absent email is None, never null', nullable: 'An absent email needs a fallback', classic_null: 'An absent email is checked by hand' }[cfg.nullSafety];
  if (!adt) {
    const extended = oop && cfg.inheritance !== 'none';
    const trait = !extended && cfg.compatibility === 'nominal' ? 'Reachable' : null;
    const [declared, ...apart] = h.withMethod('User', [...(extended ? [] : [param('name', tString)]), param('email', email)], trait, { name: 'contactLine', ret: tString, body: contactBody(h.own) }, extended ? { parent: 'Person' } : {});
    if (extended) decls.push(h.record('Person', [param('name', tString)], cfg.inheritance === 'marked' ? { open: true } : {}));
    if (apart.length) decls.push(declared);
    if (trait) decls.push(h.promise(trait, 'contactLine', tString));
    decls.push(comment(nullNote), ...(apart.length ? apart : [declared]));
  } else {
    const fields = () => [param('name', tString), param('email', email)];
    decls.push(N('TypeDecl', { kind: 'adt', name: 'User', vis: 'pub', variants: [{ name: 'Admin', fields: fields() }, { name: 'Member', fields: fields() }] }));
    decls.push(comment(nullNote), fn('contactLine', [param('user', h.borrowT(tUser))], tString, contactBody('user')));
  }

  decls.push(fn('findUser', [param('id', tInt)], h.fallible(tUser), [
    h.branch(id('id'), [[1, h.ok(ada)], [2, h.ok(linus)]], [h.fail('user not found')]),
  ]));

  const greet = h.attempt('user', call('findUser', id('id')), tUser);
  const contact = adt ? call('contactLine', h.borrow(id('user'))) : method(id('user'), 'contactLine');
  greet.push(letb('contact', contact, tString));
  const message = text(asText(id('greeting')), ', ', asText(field(id('user'), 'name')), ' <', asText(id('contact')), '>');
  greet.push(letb('message', message, tString));
  if (cfg.memory === 'manual') greet.push(call('free', id('user')));
  greet.push(h.ok(id('message')));

  const errNote = { result: 'Errors are values, ? hands them to the caller', exceptions: 'Errors unwind to the nearest handler', multi_return: 'Errors come back next to the value' }[cfg.errors];
  decls.push(comment(errNote));
  decls.push(fn('greetUser', [param('id', tInt), param('greeting', h.borrowT(tString))], h.fallible(tString), greet, { vis: 'pub' }));

  const greetCall = call('greetUser', id('id'), h.borrow(id('greeting')));
  const report = [letb('greeting', str('Hello'), tString)];
  if (cfg.errors === 'exceptions') {
    report.push(N('Try', { body: [print(greetCall)], name: 'e', handler: [print(str('Error:'), field(id('e'), 'message'))] }));
  } else if (cfg.errors === 'multi_return') {
    report.push(letMany(['message', 'err'], greetCall));
    report.push(iff(h.errPresent('err'), [print(str('Error:'), h.unwrapOpt(id('err')))], [print(h.unwrapOpt(id('message')))]));
  } else if (cfg.matching === 'if_only') {
    report.push(letb('result', greetCall, h.fallible(tString)));
    report.push(iff(method(id('result'), 'isOk'), [print(onResult(method(id('result'), 'unwrap')))], [print(str('Error:'), method(id('result'), 'unwrapErr'))]));
  } else {
    report.push(match(greetCall, [pCtor('Ok', pBind('message')), print(id('message'))], [pCtor('Err', pBind('reason')), print(str('Error:'), id('reason'))]));
  }
  decls.push(fn('report', [param('id', tInt)], null, report));

  return [...decls, ...h.entry([h.countLoop('id', 1, 3, [call('report', id('id'))], 'report')])];
}

// ---- 2. Recursion ---------------------------------------------------------
const takesListsApart = (cfg) => cfg.fnClauses === 'clauses' || cfg.matching !== 'if_only';

/** The largest number in a list, or `best` if that is larger: in versions, or in branches of one function. */
function largest(cfg) {
  const params = [param('items', T('List', tInt)), param('best', tInt)];
  const next = (best) => call('largest', id('rest'), best);
  const [first, best] = [id('first'), id('best')];
  const above = bin('>', first, best);
  const rows = cfg.armGuard === 'none'
    ? [[pList([]), best], [pList([pBind('first')], pBind('rest')), iff(above, [next(first)], [next(best)])]]
    : [[pList([]), best], [pList([pBind('first')], pBind('rest')), next(first), above], [pList([pWild()], pBind('rest')), next(best)]];
  if (cfg.fnClauses === 'clauses') return versions('largest', params, tInt, rows.map(([pattern, value, when]) => [[pattern, pBind('best')], value, when]));
  return fn('largest', params, tInt, [N('Match', { subject: id('items'), arms: rows.map(([pattern, value, when]) => ({ pattern, ...(when && { when }), body: [value] })) })]);
}

function fibProgram(cfg) {
  const h = helpers(cfg);
  const rec = bin('+', call('fibonacci', bin('-', id('n'), num(1))), call('fibonacci', bin('-', id('n'), num(2))));
  const body = cfg.matching === 'if_only'
    ? iff(bin('<=', id('n'), num(1)), [id('n')], [rec])
    : h.branch(id('n'), [[0, num(0)], [1, num(1)]], [rec]);
  return [
    cfg.fnClauses === 'clauses'
      ? versions('fibonacci', [param('n', tInt)], tInt, [[[pLit(0)], num(0)], [[pLit(1)], num(1)], [[pBind('n')], rec]], { vis: 'pub' })
      : fn('fibonacci', [param('n', tInt)], tInt, [body], { vis: 'pub' }),
    ...(takesListsApart(cfg) ? [doc('Looks at the first item, and calls itself with the rest'), largest(cfg)] : []),
    ...h.entry([letb('result', call('fibonacci', num(10)), tInt), print(str('fibonacci(10) ='), id('result')), ...(takesListsApart(cfg) ? [print(str('largest ='), call('largest', list(num(3), num(9), num(4)), num(0)))] : [])]),
  ];
}

// ---- 3. Values ------------------------------------------------------------
const GREETING = 'Zo\u00eb \ud83d\udc4b\ud83c\udffd';

/** Numbers, text, maps, copies with a change, generic code and a file: whatever has an edge somewhere. */
function valuesProgram(cfg) {
  const h = helpers(cfg);
  const whole = opensActors(cfg); // nothing is open, so nothing has to be closed
  const files = whole ? h.library('files', 'readFile') : h.library('files', 'open', ...(cfg.cleanup === 'defer' || cfg.cleanup === 'manual' ? ['close'] : []), 'readAll');
  const tItem = T('Item'), fields = [param('name', tString), { ...param('price', tInt), mutable: !canUpdate(cfg) }];
  const item = h.record('Item', fields);

  const named = cfg.callStyle === 'named';
  const sign = { ...param('sign', tString), ...(named && { default: str('$') }) };
  const tag = fn('priceTag', [param('item', h.borrowT(tItem)), sign], tString, [text(asText(field(id('item'), 'name')), ': ', asText(id('sign')), field(id('item'), 'price'))]);
  const tagOf = (of, money) => (named && !money ? call('priceTag', h.borrow(id(of))) : { ...call('priceTag', h.borrow(id(of)), str(money ?? '$')), ...(named && { names: [null, 'sign'] }) });

  // With a bound the types say what is needed. Without one, the caller brings the comparison.
  const generic = hasTypes(cfg) && cfg.generics !== 'none';
  const t = generic ? T('T') : tInt;
  const brings = generic && cfg.bounds === 'none';
  const isAbove = brings ? call('above', id('a'), id('b')) : bin('>', id('a'), id('b'));
  const larger = fn('larger', [param('a', t), param('b', t), ...(brings ? [param('above', T('Function', t, t, T('Bool')))] : [])], t, [iff(isAbove, [id('a')], [id('b')])],
    generic ? { typeParams: [{ name: 'T', bounds: cfg.bounds === 'named' ? ['Ord'] : [] }] } : {});
  const compare = brings ? [lambda(['x', 'y'], bin('>', id('x'), id('y')))] : [];

  const close = files.use('close', id('file'));
  const content = files.use('readAll', id('file'));
  const aside = cfg.cleanup === 'block' && cfg.errors === 'multi_return' && cfg.nullSafety !== 'option';
  const opened = h.attempt(aside ? 'opened' : 'file', files.use('open', id('path')), T('File'));
  const reads = {
    defer: () => [...opened, N('Defer', { value: close }), h.ok(content)],
    block: () => [...(aside ? opened : opened.slice(0, -1)), N('Using', { name: 'file', value: aside ? id('opened') : opened.at(-1).value, body: [h.ok(content)] })],
    scope: () => [...opened, h.ok(content)],
    manual: () => [...opened, letb('content', content, tString), close, h.ok(id('content'))],
  };
  const readWhole = () => [cfg.cleanup === 'defer' && N('Defer', { value: print(str('Looked for'), id('path')) }), files.use('readFile', id('path'))].filter(Boolean);
  const readNote = fn('readNote', [param('path', tString)], h.fallible(tString), whole ? readWhole() : reads[cfg.cleanup]());
  const read = call('readNote', str('notes.txt'));
  const shown = {
    result: () => [print(str('Note:'), onResult(method(read, 'unwrapOr', str('none'))))],
    exceptions: () => [print(str('Note:'), read)],
    multi_return: () => [letMany(['note', '_'], read), print(str('Note:'), h.ifAny(id('note'), str('none')))],
  }[cfg.errors]();

  const tea = make('Item', { name: str('tea'), price: num(4) });
  const cheaper = canUpdate(cfg)
    ? { lines: [letb('sale', N('Update', { object: id('tea'), ctor: 'Item', changes: [{ name: 'price', value: num(3) }], fields: ['name', 'price'] }), tItem)], name: 'sale' }
    : { lines: [N('Assign', { target: field(id('tea'), 'price'), value: num(3) })], name: 'tea' };
  const stock = N('Map', { entries: [['tea', 3], ['jam', 0]].map(([key, n]) => ({ key: str(key), value: num(n) })) });
  const has = (key, value) => applies(key, cfg) && cfg[key] === value;
  const letters = cfg.textAccess === 'direct' ? id('greeting') : call('chars', id('greeting'));
  const tenth = (n) => (has('decimals', 'builtin') ? call('Decimal', str(`0.${n}`)) : num(float(n / 10)));
  const inStock = N('Index', { object: id('stock'), index: str('tea') });
  return [
    ...files.imports,
    item,
    doc('The name and price of an item, ready to print'), tag,
    larger,
    doc(whole || cfg.cleanup === 'manual' ? 'What a file says' : 'What a file says. It is closed again in any case'), readNote,
    ...h.entry([
      print(str('7 / 2 ='), bin('/', num(7), num(2))),
      print(str('-7 % 2 ='), bin('%', num(-7), num(2))),
      print(str('0.1 + 0.2 ='), bin('+', tenth(1), tenth(2))),
      letb('hours', num(3), tInt),
      print(str('Pay:'), bin('*', has('numberMix', 'explicit') ? call('toFloat', id('hours')) : id('hours'), num(float(12.5)))),
      has('intSizes', 'sized') && print(str('One byte:'), bin('+', call('U8', num(250)), num(5))),
      has('floatZero', 'infinity') && print(str('1.0 / 0.0 ='), bin('/', num(float(1)), num(float(0)))),
      letb('greeting', str(GREETING), tString),
      print(str('Characters:'), call(of('strings', 'length'), id('greeting')), str('First:'), h.at(letters, num(0))),
      print(str('Joined:'), joinTwo(cfg, str('tea'), str('pot'))),
      print(str('Bytes:'), call(of(has('bytesType', 'own') ? 'bytes' : 'lists', 'length'), has('bytesType', 'own') ? N('Bytes', { value: new Bytes([...new TextEncoder().encode('No\u00ebl')]) }) : call('bytes', str('No\u00ebl')))),
      has('sets', 'builtin') && print(str('Different:'), call(of('sets', 'length'), call('set', list(num(3), num(5), num(3))))),
      letb('stock', stock, T('Map', tString, tInt)),
      print(str('Tea:'), cfg.indexing === 'optional' ? h.ifAny(inStock, num(0)) : inStock, str('Milk:'), call('hasKey', id('stock'), str('milk'))),
      letb('tea', tea, tItem),
      print(tagOf('tea')),
      ...cheaper.lines,
      print(tagOf(cheaper.name, '\u20ac')),
      print(str('Larger:'), call('larger', num(3), num(5), ...compare)),
      ...shown,
      ...(cfg.memory === 'manual' ? [...new Set(['tea', cheaper.name])].map((name) => call('free', id(name))) : []),
    ].filter(Boolean)),
  ];
}

const valuesOutput = (cfg) => [
  `7 / 2 = ${cfg.division === 'int' ? 3 : 3.5}`, `-7 % 2 = ${cfg.intRounding === 'down' ? 1 : -1}`, `0.1 + 0.2 = ${cfg.decimals === 'builtin' ? '0.3' : '0.30000000000000004'}`, 'Pay: 37.5',
  ...(cfg.intSizes === 'sized' ? ['One byte: 255'] : []), ...(cfg.floatZero === 'infinity' ? ['1.0 / 0.0 = inf'] : []),
  `Characters: ${characters(GREETING, cfg).length} First: ${cfg.textUnit === 'byte' ? 90 : 'Z'}`, 'Joined: teapot', 'Bytes: 5', ...(cfg.sets === 'builtin' ? ['Different: 2'] : []), 'Tea: 3 Milk: false', 'tea: $4', 'tea: \u20ac3', 'Larger: 5', ...(!opensActors(cfg) ? ['[notes.txt closed]'] : cfg.cleanup === 'defer' ? ['Looked for notes.txt'] : []), 'Note: Buy tea',
];

// ---- 4. Data types --------------------------------------------------------
/** Whether an ordinary function can look which shape a value has. */
const tellsShapes = (cfg) => cfg.matching !== 'if_only' || cfg.fnClauses === 'clauses';

/** Declares types, and then makes, changes, compares and takes apart their values, as this design has it. */
function dataProgram(cfg) {
  const h = helpers(cfg);
  const names = applies('typeAlias', cfg) ? cfg.typeAlias : 'none';
  const [renamed, distinct] = [['alias', 'both'].includes(names), ['distinct', 'both'].includes(names)];
  const tSeats = renamed ? T('Seats') : tInt, tId = distinct ? T('TicketId') : tInt, tTicket = T('Ticket');
  const number = (n) => (distinct ? call('TicketId', num(n)) : num(n));
  const inside = cfg.fieldPrivacy === 'each' ? { vis: 'priv' } : {};
  const defaults = cfg.fieldDefaults === 'on';
  const ticket = (n, guest) => make('Ticket', { id: number(n), guest: str(guest), seats: defaults ? null : num(1) });
  const canChange = h.canMutate && !h.owned;

  const types = [
    renamed && doc('Another name for a type that exists'),
    renamed && N('AliasDecl', { name: 'Seats', vis: 'pub', to: tInt }),
    distinct && doc('A type of its own: no other Int is a ticket number'),
    distinct && N('TypeDecl', { kind: 'adt', distinct: true, name: 'TicketId', vis: 'pub', variants: [{ name: 'TicketId', fields: [param('value', tInt)] }] }),
    doc(cfg.fieldPrivacy === 'type' ? 'One shape. Other modules cannot see what is in it' : 'One shape, with everything in it'),
    h.record('Ticket', [{ ...param('id', tId), ...inside }, param('guest', tString), { ...param('seats', tSeats), mutable: true, ...(defaults && { default: num(1) }) }], cfg.fieldPrivacy === 'type' ? { opaque: true } : {}),
  ];

  // Several shapes: variants, or types of their own that share a function.
  const variants = cfg.dataModel === 'adt' || cfg.variants !== 'none';
  const tells = tellsShapes(cfg);
  const voucher = text('voucher ', asText(id('name')));
  const card = [param('name', tString)], coupon = [param('name', tString), param('amount', tInt)];
  // A card is a type by itself. It is one of the shapes, or a shape has one in it.
  const listed = listsTypes(cfg), held = [param('card', T('Card'))];
  const shapes = !variants ? sharedShapes(cfg, h, card, coupon) : [
    doc('A type by itself, and a part of the next one'),
    h.record('Card', card),
    listed && h.record('Voucher', coupon),
    doc(listed ? 'Several shapes, and the types above are two of them' : 'Several shapes, and one of them has a whole Card in it'),
    N('TypeDecl', { kind: 'adt', name: 'Payment', vis: 'pub', variants: [
      tells && { name: 'Cash', fields: [] },
      ...(listed ? [{ name: 'Card', fields: [] }, { name: 'Voucher', fields: [] }] : [{ name: 'ByCard', fields: held }, { name: 'Voucher', fields: tells ? coupon : [...held, coupon[1]] }]),
    ].filter(Boolean) }),
    describe(cfg, [
      [pCtor('Cash'), str('cash')],
      listed ? [pFields('Card', { name: pBind('name') }), id('name')] : [pFields('ByCard', { card: pBind('card') }), field(id('card'), 'name')],
      [pFields('Voucher', { name: pBind('name'), amount: pWild() }), voucher],
    ], tells),
  ].filter(Boolean);
  // What a ticket and a card can both be asked for.
  const shares = hasTraits(cfg);
  const typed = cfg.generics !== 'none' && cfg.bounds === 'named';
  const title = (value) => call('titled', h.borrow(value));
  const titles = !shares ? [] : [
    doc('One function, with its own version for every type that has an impl'),
    N('TraitDecl', { name: 'Titled', vis: 'plain', methods: [fn('title', [param('item', h.borrowT(T('Self')))], tString, null, { vis: 'plain' })] }),
    ...[['Ticket', 'guest'], ['Card', 'name']].map(([name, has]) => N('ImplDecl', { trait: 'Titled', target: name, methods: [fn('title', [param('item', null)], tString, [field(id('item'), has)], { vis: 'plain', bare: true })] })),
    typed && doc('Takes any type that has one'),
    typed && fn('titled', [param('item', h.borrowT(T('T')))], tString, [text('for ', asText(N('Call', { callee: N('Path', { module: 'Titled', name: 'title' }), args: [id('item')] })))], { vis: 'plain', typeParams: [{ name: 'T', bounds: ['Titled'] }] }),
  ].filter(Boolean);
  const entitle = (value) => (typed ? title(value) : N('Call', { callee: N('Path', { module: 'Titled', name: 'title' }), args: [h.borrow(value)] }));
  const paid = (value) => (variants ? call('describe', h.borrow(value)) : method(value, 'describe'));
  const visa = variants && !listed ? make('ByCard', { card: id('card') }) : id('card');
  const inHand = tells || listed || !variants;
  const tea = make('Voucher', { ...(inHand ? { name: str('TEA') } : { card: make('Card', { name: str('TEA') }) }), amount: num(5) });

  const bigger = canUpdate(cfg)
    ? [letb('second', N('Update', { object: id('first'), ctor: 'Ticket', changes: [{ name: 'seats', value: num(4) }], fields: ['id', 'guest', 'seats'] }), tTicket), print(str('Seats:'), field(id('second'), 'seats'))]
    : [letb('second', ticket(8, 'Linus'), tTicket), N('Assign', { target: field(id('second'), 'seats'), value: num(4) }), print(str('Seats:'), field(id('second'), 'seats'))];
  const third = canChange ? [
    comment(sharesValues(cfg) ? 'Both names mean the same ticket' : 'The other name gets a copy'),
    letb('third', id('second'), tTicket, !marksFields(cfg)),
    N('Assign', { target: field(id('third'), 'seats'), value: num(5) }),
    print(str('Changed:'), field(id('second'), 'seats'), field(id('third'), 'seats')),
  ] : [];
  const parts = hasPatterns(cfg)
    ? [N('Let', { names: ['guest', 'seats'], mutable: false, ann: null, pattern: pFields('Ticket', { id: pWild(), guest: pBind('guest'), seats: pBind('seats') }), value: id('second') }), print(str('Taken apart:'), id('guest'), id('seats'))]
    : [print(str('Taken apart:'), field(id('second'), 'guest'), field(id('second'), 'seats'))];

  return [
    ...types, ...shapes, ...titles,
    ...h.entry([
      letb('first', ticket(7, 'Ada'), tTicket),
      print(str('Ticket:'), field(id('first'), 'id'), field(id('first'), 'guest'), field(id('first'), 'seats')),
      letb('same', ticket(7, 'Ada'), tTicket),
      print(str('Equal:'), bin('==', id('first'), id('same'))),
      ...bigger,
      cfg.ordering === 'fields'
        ? print(str('Smaller:'), bin('<', id('same'), id('second')))
        : print(str('Smaller:'), bin('<', field(id('same'), 'seats'), field(id('second'), 'seats'))),
      ...third, ...parts,
      ...(variants && tells ? [print(str('Paid with'), paid(id('Cash')))] : []),
      letb('card', make('Card', { name: str('Visa') }), T('Card')),
      print(str('Paid with'), paid(visa)),
      print(str('Paid with'), paid(tea)),
      ...(shares ? [print(str('Titles:'), entitle(id('second')), entitle(id('card')))] : []),
      ...(cfg.memory === 'manual' ? ['first', 'same', 'second', ...(canChange && !sharesValues(cfg) ? ['third'] : []), 'card'].map((name) => call('free', id(name))) : []),
    ]),
  ].filter(Boolean);
}

/** Two names can stand for one value that changes. */
const sharesValues = (cfg) => !applies('copying', cfg) || cfg.copying === 'share';

/** What a payment is called: one version or branch for every shape, or a field they all have. */
function describe(cfg, rows, tells) {
  const h = helpers(cfg);
  const params = [param('payment', h.borrowT(T('Payment')))];
  if (!tells) return fn('describe', params, tString, [listsTypes(cfg) ? field(id('payment'), 'name') : field(field(id('payment'), 'card'), 'name')]);
  if (cfg.fnClauses === 'clauses') return versions('describe', params, tString, rows.map(([pattern, value]) => [[pattern], value]));
  return fn('describe', params, tString, [match(id('payment'), ...rows)]);
}

/** Without variants, every shape is a type, and a trait or interface says what they have in common. */
function sharedShapes(cfg, h, card, coupon) {
  const trait = cfg.compatibility === 'nominal' ? 'Payment' : null;
  const label = field(id(h.own), 'name');
  const does = (body) => ({ name: 'describe', ret: tString, body: [body] });
  return [
    doc('Several shapes: types that have a function in common'),
    trait && h.promise(trait, 'describe', tString),
    ...h.withMethod('Card', card, trait, does(label)),
    ...h.withMethod('Voucher', coupon, trait, does(text('voucher ', asText(label)))),
  ];
}

function dataOutput(cfg) {
  const id = applies('typeAlias', cfg) && ['distinct', 'both'].includes(cfg.typeAlias) ? 'TicketId(7)' : '7';
  const variants = cfg.dataModel === 'adt' || cfg.variants !== 'none';
  const changes = cfg.mutability !== 'pure_immutable' && cfg.memory !== 'ownership';
  const seats = changes && sharesValues(cfg) ? 5 : 4;
  return [
    `Ticket: ${id} Ada 1`, `Equal: ${!applies('equality', cfg) || cfg.equality === 'content'}`, 'Seats: 4', 'Smaller: true',
    ...(changes ? [`Changed: ${seats} 5`] : []), `Taken apart: ${canUpdate(cfg) ? 'Ada' : 'Linus'} ${seats}`,
    ...(variants && tellsShapes(cfg) ? ['Paid with cash'] : []), 'Paid with Visa', `Paid with ${variants && !tellsShapes(cfg) ? '' : 'voucher '}TEA`,
    ...(hasTraits(cfg) ? [cfg.generics !== 'none' && cfg.bounds === 'named' ? `Titles: for ${canUpdate(cfg) ? 'Ada' : 'Linus'} for Visa` : `Titles: ${canUpdate(cfg) ? 'Ada' : 'Linus'} Visa`] : []),
  ];
}

// ---- 5. Data Pipeline -----------------------------------------------------
function pipelineProgram(cfg) {
  const h = helpers(cfg);
  const scores = letb('scores', list(...[62, 71, 88, 97, 54, 79].map(num)), T('List', tInt));
  const passes = lambda(['score'], bin('>=', id('score'), num(70)));
  const curve = lambda(['score'], [letb('raised', bin('+', id('score'), num(5)), tInt), call('min', id('raised'), num(100))]);
  const sum = lambda(['acc', 'score'], bin('+', id('acc'), id('score')));
  const length = () => method(id('scores'), 'length');

  if (cfg.pipeOp === 'enabled' || cfg.loops === 'functional' || !h.canMutate) {
    const usePipe = cfg.pipeOp === 'enabled';
    const curved = usePipe
      ? pipe(id('scores'), call('filter', passes), call('map', curve))
      : method(method(id('scores'), 'filter', passes), 'map', curve);
    const total = usePipe ? pipe(id('curved'), call('reduce', num(0), sum)) : method(id('curved'), 'reduce', num(0), sum);
    let show;
    if (cfg.loops === 'c_for' && h.canMutate) {
      show = N('CFor', {
        init: letb('i', num(0), tInt, true), cond: bin('<', id('i'), method(id('curved'), 'length')),
        step: N('Assign', { target: id('i'), value: bin('+', id('i'), num(1)) }), body: [print(h.at(id('curved'), id('i')))],
      });
    } else if (cfg.loops === 'for_in') show = N('ForIn', { name: 'score', iter: id('curved'), body: [print(id('score'))] });
    else show = usePipe ? pipe(id('curved'), call('forEach', id('print'))) : method(id('curved'), 'forEach', id('print'));
    return [
      comment('Keep passing scores, add 5 points up to 100, add them up'),
      ...h.entry([scores, letb('curved', curved, T('List', tInt)), show, letb('total', total, tInt), print(str('Total:'), id('total'))]),
    ];
  }

  const inner = (score) => iff(bin('>=', score, num(70)), [
    letb('curved', call('min', bin('+', score, num(5)), num(100)), tInt),
    print(id('curved')),
    N('Assign', { target: id('total'), value: bin('+', id('total'), id('curved')) }),
  ]);
  const loop = cfg.loops === 'for_in'
    ? N('ForIn', { name: 'score', iter: id('scores'), body: [inner(id('score'))] })
    : N('CFor', {
      init: letb('i', num(0), tInt, true), cond: bin('<', id('i'), length()),
      step: N('Assign', { target: id('i'), value: bin('+', id('i'), num(1)) }), body: [inner(h.at(id('scores'), id('i')))],
    });
  return [
    comment('Keep passing scores, add 5 points up to 100, add them up'),
    ...h.entry([scores, letb('total', num(0), tInt, true), loop, print(str('Total:'), id('total'))]),
  ];
}

// ---- 6. Concurrency -------------------------------------------------------
function asyncProgram(cfg) {
  const h = helpers(cfg);
  const health = str('/api/v1/health'), ready = str('/api/v1/ready');
  const release = cfg.memory === 'manual' ? [call('free', id('res'))] : [];
  const net = h.library('http', 'httpGet');
  // Among actors that fail with a Result, a page that did not come is one too.
  const mayFail = cfg.concurrency === 'actors' && cfg.errors === 'result';
  const get = net.use('httpGet', id('url'));
  const fetchRes = (awaited) => letb('res', awaited ? N('Await', { value: get }) : mayFail ? onResult(method(get, 'unwrap')) : get, T('Response'));
  const status = letb('status', field(id('res'), 'status'), tInt);

  if (cfg.concurrency === 'async_await') {
    return [
      ...net.imports,
      fn('fetchHealth', [param('url', tString)], tInt, [fetchRes(true), status, ...release, id('status')], { vis: 'pub', async: true }),
      ...h.entry([
        comment('Both requests are in flight before the first await'),
        letb('health', call('fetchHealth', health), T('Future', tInt)),
        letb('ready', call('fetchHealth', ready), T('Future', tInt)),
        print(health, N('Await', { value: id('health') })),
        print(ready, N('Await', { value: id('ready') })),
      ], true),
    ];
  }

  if (cfg.concurrency === 'csp_channels') {
    const tChan = T('Channel', tInt);
    const start = (url, ch) => N('Spawn', { value: call('fetchHealth', url, id(ch)) });
    return [
      ...net.imports,
      fn('fetchHealth', [param('url', tString), param('out', tChan)], null, [
        fetchRes(false), status, ...release, N('ChanSend', { channel: id('out'), value: id('status') }),
      ], { vis: 'pub' }),
      ...h.entry([
        letb('health', call('Channel', num(1)), tChan),
        letb('ready', call('Channel', num(1)), tChan),
        start(health, 'health'),
        start(ready, 'ready'),
        comment('Receiving blocks until the task has sent'),
        print(health, N('ChanRecv', { channel: id('health') })),
        print(ready, N('ChanRecv', { channel: id('ready') })),
      ]),
    ];
  }

  if (cfg.actorForm === 'server') return serverProgram(cfg, h, starting(cfg, ['HealthChecker', 'checker']), { health, ready, net, get, mayFail, fetchRes, release });
  if (checksMessages(cfg)) {
    const start = starting(cfg, ['Reporter', 'reporter'], ['HealthChecker', 'checker']);
    const job = (url) => tell(id('checker'), call('Check', url, id('reporter')));
    const result = [param('url', tString), param('status', tInt)];
    const work = [param('url', tString), param('replyTo', leadsTo(cfg, 'Reporter'))];
    return [
      ...net.imports,
      ...start.registry,
      comment('An actor says what it accepts, and receive has to cover all of it'),
      N('ActorDecl', { name: 'Reporter', vis: 'pub', messages: [{ name: 'Healthy', params: result }], body: [receive([pCtor('Healthy', pBind('url'), pBind('status')), print(id('url'), id('status'))])] }),
      N('ActorDecl', {
        name: 'HealthChecker', vis: 'pub', messages: [{ name: 'Check', params: work }], body: [
          receive([pCtor('Check', pBind('url'), pBind('replyTo')), fetchRes(false), status, ...release, tell(id('replyTo'), call('Healthy', id('url'), id('status')))]),
        ],
      }),
      ...start.supervisor,
      ...h.entry([
        ...start.lines,
        job(health), job(ready),
        ...(cfg.programEnd === 'exit' ? [comment('The program ends with main, so main has to wait'), call('sleep', num(500))] : []),
      ]),
    ];
  }

  const start = starting(cfg, ['HealthChecker', 'checker']);

  const ask = (url) => tell(id('checker'), call('Check', url, id('self')));
  return [
    ...net.imports,
    ...start.registry,
    N('ActorDecl', {
      name: 'HealthChecker', vis: 'pub', body: [
        receive([pCtor('Check', pBind('url'), pBind('sender')), fetchRes(false), status, ...release,
          tell(id('sender'), call('Healthy', id('url'), id('status')))]),
      ],
    }),
    ...start.supervisor,
    fn('awaitReply', [], null, [receive([pCtor('Healthy', pBind('url'), pBind('status')), print(id('url'), id('status'))])]),
    ...h.entry([
      ...start.lines,
      ask(health), ask(ready),
      comment('Replies arrive in our own mailbox'),
      call('awaitReply'), call('awaitReply'),
    ]),
  ];
}

const receive = (...arms) => N('Receive', { arms: arms.map(([pattern, ...body]) => ({ pattern, body })) });

/** How a sample starts its actors and names them: through a supervisor and registries, where the language has them. */
function starting(cfg, ...actors) {
  const { actorAddress } = cfg;
  const filed = actorAddress === 'registry';
  const address = (name) => addressIn(cfg, `${name}s`, `${name}:1`);
  const type = (of) => (cfg.actorAddress === 'registry' ? T('Ref', T(of)) : leadsTo(cfg, of));
  const registry = filed ? actors.map(([actor, name]) => N('RegistryDecl', { name: `${name}s`, ann: T(actor) })) : [];
  const names = (value) => actors.map(([actor, name]) => letb(name, value(name, actor), filed ? leadsTo(cfg, actor) : type(actor)));
  if (!hasSupervisors(cfg)) {
    return {
      registry, supervisor: [],
      lines: actorAddress === 'name' ? actors.map(([actor, name]) => spawn(call(actor), name)) : names((name, actor) => spawn(call(actor), filed ? address(name) : null)),
      current: id(actors[0][1]),
    };
  }
  const direct = actorAddress === 'ref' || actorAddress === 'pid';
  return {
    registry, supervisor: [supervisor('App', 'one', actors.map(([actor, name]) => child(call(actor), filed ? address(name) : name)))],
    lines: direct ? [letb('app', spawn(call('App')), type('App')), ...names((name) => field(id('app'), name))]
      : [spawn(call('App')), ...(filed ? names(address) : [])],
    // A process id only lasts until the next crash, so it is looked up again.
    current: actorAddress === 'pid' ? field(id('app'), actors[0][1]) : id(actors[0][1]),
  };
}

/** The same job for a server: it remembers what to watch, and reports when asked. */
function serverProgram(cfg, h, start, { health, ready, net, get, mayFail, fetchRes, release }) {
  const tList = T('List', tString);
  const split = cfg.handlers === 'split';
  const added = call('append', id('watched'), id('url'));
  const line = text(asText(id('url')), ' ', field(id('res'), 'status'));
  const report = h.answer('found', N('Ask', { target: id('checker'), message: call('Report') }));
  const results = h.send(id('watched'), 'map', id('check'));
  return [
    ...net.imports,
    ...start.registry,
    N('ServerDecl', {
      name: 'HealthChecker', vis: 'pub', params: [], state: [{ name: 'watched', ann: tList, value: list() }],
      handlers: [
        handler(split ? 'cast' : 'on', 'Watch', [param('url', tString)], null, [
          changeState(cfg, 'watched', added),
        ]),
        handler(split ? 'call' : 'on', 'Report', [], tList, [repliesAnytime(cfg) ? N('Reply', { value: results }) : results]),
      ],
    }),
    ...start.supervisor,
    fn('check', [param('url', tString)], tString, mayFail && cfg.matching !== 'if_only' && !release.length
      ? [match(get, [pCtor('Ok', pBind('res')), line], [pCtor('Err', pBind('why')), text(asText(id('url')), ': ', asText(id('why')))])]
      : [fetchRes(false), letb('line', line, tString), ...release, id('line')]),
    ...h.entry([
      ...start.lines,
      comment('Watch is sent and forgotten; Report waits for its reply'),
      tell(id('checker'), call('Watch', health)),
      tell(id('checker'), call('Watch', ready)),
      ...report.before,
      letb('report', report.value, tList),
      h.each(id('report'), 'line', [print(id('line'))], id('print')),
      ...(cfg.programEnd === 'exit' ? [comment('The program ends with main, so a service keeps main asleep'), call('sleep', id('infinity'))] : []),
    ]),
  ];
}

// ---- 7. Crashes -----------------------------------------------------------
/** Whether an actor that crashed can be reached again, which takes a restart and an address that survives it. */
const comesBack = (cfg) => cfg.onCrash === 'supervisor' || (cfg.onCrash === 'restart' && cfg.actorAddress !== 'pid');

/** An actor gets a message it cannot handle. Where any crash ends the program, it is asked to stop instead. */
function crashProgram(cfg) {
  if (cfg.concurrency !== 'actors') return [];
  const h = helpers(cfg);
  const server = cfg.actorForm === 'server';
  const [actor, name] = server ? ['Counter', 'counter'] : ['Printer', 'printer'];
  const start = starting(cfg, [actor, name]);
  const ends = cfg.onCrash === 'escalate';
  const send = (to, ...message) => tell(to, call(...message));
  const refuse = iff(bin('<', id('n'), num(0)), [call('panic', str('negative amount'))]);
  const added = bin('+', id('count'), id('n'));
  const kind = (split) => (cfg.handlers === 'split' ? split : 'on');
  const total = (target, name) => { const { before, value } = h.answer(name, N('Ask', { target, message: call('Total') })); return [...before, print(str('Total'), value)]; };

  const declared = server
    ? N('ServerDecl', {
      name: actor, vis: 'pub', params: [], state: [{ name: 'count', ann: tInt, value: num(0) }],
      handlers: [
        handler(kind('cast'), 'Add', [param('n', tInt)], null, [!ends && refuse, changeState(cfg, 'count', added)].filter(Boolean)),
        ends && handler(kind('cast'), 'Close', [], null, [N('Stop')]),
        handler(kind('call'), 'Total', [], tInt, [repliesAnytime(cfg) ? N('Reply', { value: id('count') }) : id('count')]),
      ].filter(Boolean),
    })
    : N('ActorDecl', {
      name: actor, vis: 'pub', messages: [{ name: 'Job', params: [param('n', tInt)] }, ...(ends ? [{ name: 'Close', params: [] }] : [])], body: [receive(
        [pCtor('Job', pBind('n')), !ends && refuse, print(str('Job'), id('n'))].filter(Boolean),
        ...(ends ? [[pCtor('Close'), N('Stop')]] : []))],
    });

  const watched = cfg.monitoring !== 'none';
  return [
    ...start.registry,
    declared,
    ...start.supervisor,
    ...h.entry([
      ...start.lines,
      watched && N('Monitor', { value: id(name) }),
      server ? send(id(name), 'Add', num(5)) : send(id(name), 'Job', num(5)),
      ...(server ? total(id(name), 'before') : []),
      ends ? send(id(name), 'Close') : server ? send(id(name), 'Add', num(-1)) : send(id(name), 'Job', num(-1)),
      ...(watched
        ? [comment('Whoever monitors an actor is told how it ended'), receive([pCtor('Down', pWild(), pBind('reason')), print(str('Down:'), id('reason'))])]
        : [comment('Nothing announces the end, so we can only wait and look'), call('sleep', num(1))]),
      ...(comesBack(cfg)
        ? [comment(server ? 'It started over with its first state' : 'It works again'), ...(server ? total(start.current, 'after') : [send(start.current, 'Job', num(7)), ...(cfg.programEnd === 'exit' ? [comment('The program ends with main, so main has to wait'), call('sleep', num(1))] : [])])]
        : watched ? [] : [print(str('Alive:'), call('alive', id(name)))]),
    ].filter(Boolean)),
  ];
}

function crashOutput(cfg) {
  const server = cfg.actorForm === 'server';
  const crash = { supervisor: 'App restarted it', restart: 'Restarted', stop: 'Stopped' }[cfg.onCrash];
  return [
    server ? 'Total 5' : 'Job 5',
    crash && `[${server ? 'Counter' : 'Printer'} crashed: negative amount. ${crash}]`,
    cfg.monitoring !== 'none' && `Down: ${crash ? 'negative amount' : 'normal'}`,
    comesBack(cfg) ? (server ? 'Total 0' : 'Job 7') : cfg.monitoring === 'none' && 'Alive: false',
  ].filter(Boolean);
}

// ---- 8. Control flow ------------------------------------------------------
function flowProgram(cfg) {
  const h = helpers(cfg);
  const at = (op, n) => bin(op, id('score'), num(n));
  const grade = fn('grade', [param('score', tInt)], tString, [
    h.leaveUnless(at('>=', 0), at('<', 0), [ret(str('invalid'))]),
    iff(at('>=', 90), [str('A')], iff(at('>=', 75), [str('B')], [str('C')])),
  ]);

  // How often 3 can be doubled before it passes 100.
  const loops = cfg.loops !== 'functional' && h.canMutate;
  const set = (name, value) => N('Assign', { target: id(name), value });
  const done = bin('>', id('size'), num(100));
  const doubled = bin('*', id('size'), num(2)), counted = bin('+', id('times'), num(1));
  const doublings = loops
    ? fn('doublings', [param('start', tInt)], tInt, [
      letb('size', id('start'), tInt, true),
      letb('times', num(0), tInt, true),
      N('Loop', { body: [iff(done, [N('Break')]), set('size', doubled), set('times', counted)] }),
      id('times'),
    ])
    : fn('doublings', [param('size', tInt), param('times', tInt)], tInt, [iff(done, [id('times')], [call('doublings', doubled, counted)])]);

  // The first row and column whose product is six, which means leaving two loops at once.
  const isSix = bin('==', bin('*', id('row'), id('col')), num(6));
  const found = print(str('Found'), id('row'), id('col'));
  const nested = (leave, label) => ({ ...h.countLoop('row', 1, 3, [h.countLoop('col', 1, 3, [iff(isSix, [found, leave])])]), ...(label && { label }) });
  const labeled = h.canLoop && cfg.loopExit === 'labeled';
  const next = (row, col) => call('findSix', row, col);
  const search = labeled ? null : h.canLoop
    ? fn('findSix', [], null, [nested(N('Return', { value: null }))])
    : fn('findSix', [param('row', tInt), param('col', tInt)], null, [
      iff(isSix, [found], iff(bin('<', id('col'), num(3)), [next(id('row'), bin('+', id('col'), num(1)))], [next(bin('+', id('row'), num(1)), num(1))])),
    ]);

  return [
    grade,
    doc(loops ? 'Counts in an endless loop with a way out' : cfg.loops === 'functional' ? 'Without loops, a function calls itself' : 'Nothing can be reassigned, so a function calls itself'),
    doublings,
    search && doc(h.canLoop ? 'Returns to leave both loops at once' : 'Searches by calling itself'),
    search,
    ...h.entry([
      print(call('grade', num(95)), call('grade', num(60)), call('grade', num(-1))),
      letb('names', list(str('Ada'), str('Linus')), T('List', tString)),
      h.eachIndexed('names', 'i', 'name', (i, name) => [print(i, name)]),
      letb('even', h.collect('n', h.range(1, 3), bin('*', id('n'), num(2))), T('List', tInt)),
      print(id('even')),
      letb('times', loops ? call('doublings', num(3)) : call('doublings', num(3), num(0)), tInt),
      letb('pace', h.choose(bin('>', id('times'), num(9)), str('slow'), str('fast')), tString),
      print(id('times'), id('pace')),
      labeled ? nested(N('Break', { label: 'rows' }), 'rows') : h.canLoop ? call('findSix') : next(num(1), num(1)),
    ]),
  ].filter(Boolean);
}

// ---- 9. Documentation -----------------------------------------------------
/** A small module that is described as completely as the design allows. */
function docsProgram(cfg) {
  const h = helpers(cfg);
  const params = [{ name: 'price', about: 'what one costs, in cents' }, { name: 'count', about: 'how many there are' }];
  return [
    describes(cfg) && cfg.docModule === 'top' && moduleDoc('Prices, in whole cents.\nNothing is rounded before the end.'),
    doc('What several of the same cost.', { params, returns: 'the sum', example: [call('total', num(10), num(3)), num(30)] }),
    fn('total', [param('price', tInt), param('count', tInt)], tInt, [bin('*', id('price'), id('count'))], { vis: 'pub' }),
    doc('Takes a tenth off.', { example: [call('reduced', num(30)), num(27)] }),
    fn('reduced', [param('price', tInt)], tInt, [bin('-', id('price'), call('tenth', id('price')))], { vis: 'pub' }),
    comment('Nobody outside sees this one, so an ordinary comment is enough'),
    fn('tenth', [param('price', tInt)], tInt, [cfg.division === 'int' ? bin('/', id('price'), num(10)) : call('toInt', bin('/', id('price'), num(10)))]),
    ...h.entry([letb('sum', call('total', num(10), num(3)), tInt), print(id('sum')), print(call('reduced', id('sum')))]),
  ].filter(Boolean);
}

/** A function that looks at one value: in versions, or in branches. */
const looksAt = (cfg, name, value, type, ret, rows) => (cfg.fnClauses === 'clauses'
  ? versions(name, [param(value, type)], ret, rows.map(([pattern, result]) => [[pattern], result]))
  : fn(name, [param(value, type)], ret, [N('Match', { subject: id(value), arms: rows.map(([pattern, result]) => ({ pattern, body: [result] })) })]));

/** Takes texts apart around what is known, and bytes by how their parts are stored. */
function bytesProgram(cfg) {
  const h = helpers(cfg);
  const tBytes = T('Bytes'), raw = (value) => N('Bytes', { value: new Bytes(value) });
  const [joins, packs] = [joinsInPatterns(cfg), packsBytes(cfg)];
  const size = call(of('bytes', 'length'), id('name'));
  return [
    joins && doc('Says what a line asks for'),
    joins && looksAt(cfg, 'asked', 'line', tString, tString, [
      [pJoin('GET /users/', pBind('user'), '.json'), text('data of ', asText(id('user')))],
      [pJoin('GET ', pBind('path')), text('page ', asText(id('path')))],
      [pWild(), str('no idea')],
    ]),
    packs && doc('One byte for the kind, two for the size, and then the name'),
    packs && fn('packed', [param('name', tBytes)], tBytes, [packed([[num(1), unit('U8')], [size, unit('U16')], [id('name'), unit('Bytes')]])]),
    packs && doc('The name in such a message, whatever comes after it'),
    packs && looksAt(cfg, 'nameIn', 'message', tBytes, tBytes, [
      [pBytes([[pLit(1), unit('U8')], [pBind('size'), unit('U16')], [pBind('name'), unit('Bytes', id('size'))]], pWild()), id('name')],
      [pWild(), raw([])],
    ]),
    packs && doc('Parts can be smaller than a byte: here it is the last four bits'),
    packs && looksAt(cfg, 'kindOf', 'frame', tBytes, tInt, [
      [pBytes([[pWild(), unit('Bits', 4)], [pBind('kind'), unit('Bits', 4)]], pWild()), id('kind')],
      [pWild(), num(0)],
    ]),
    ...h.entry([
      ...(joins ? ['GET /users/ada.json', 'GET /notes', 'hello'].map((line) => print(call('asked', str(line)))) : []),
      ...(packs ? [letb('message', call('packed', raw([65, 100, 97])), tBytes), print(id('message')), print(call('nameIn', id('message'))), print(call('kindOf', raw([0x81, 5])))] : []),
    ]),
  ].filter(Boolean);
}
const bytesOutput = (cfg) => [...(joinsInPatterns(cfg) ? ['data of ada', 'page /notes', 'no idea'] : []), ...(packsBytes(cfg) ? ['b"\\x01\\x00\\x03Ada"', 'b"Ada"', '1'] : [])];

/** Reads JSON right into declared types, and says what does not fit. */
function formatsProgram(cfg) {
  const h = helpers(cfg);
  const notes = hasNotes(cfg), several = cfg.dataModel === 'adt' || cfg.variants !== 'none';
  const tUser = T('User'), tRead = T('Result', tUser, tString);
  const named = (as) => (notes ? { notes: [note('json.Name', str(as))] } : {});
  const role = several && { ...param('role', T('Role')), ...(cfg.fieldDefaults === 'on' && { default: id('Guest') }) };
  const [name, tags] = [notes ? 'userName' : memberKey('name', cfg), memberKey('tags', cfg)];
  const level = memberKey('level', cfg);
  const member = cfg.shapeTag === 'outer' ? `{"${notes ? 'member' : 'Member'}": {"${level}": 3}}` : `{"type": "${notes ? 'member' : 'Member'}", "${level}": 3}`;
  const texts = [
    `{"${name}": "Ada", "${tags}": ["math", "code"]${several ? `, "${memberKey('role', cfg)}": ${member}` : ''}}`,
    `{"${name}": "Linus", "${tags}": [1]}`,
    '{"nobody": true}',
  ];
  const show = cfg.matching === 'if_only'
    ? [iff(method(id('found'), 'isOk'), [print(call('jsonWrite', onResult(method(id('found'), 'unwrap'))))], [print(method(id('found'), 'unwrapErr'))])]
    : [match(id('found'), [pCtor('Ok', pBind('user')), print(call('jsonWrite', id('user')))], [pCtor('Err', pBind('why')), print(id('why'))])];
  return [
    notes && doc('An annotation of this program. Whoever looks at the type finds it there'),
    notes && N('AnnotationDecl', { name: 'Table', vis: 'plain', params: [param('name', tString)] }),
    several && N('TypeDecl', { kind: 'adt', name: 'Role', vis: 'pub', variants: [{ name: 'Guest', fields: [] }, { name: 'Member', fields: [param('level', tInt)], ...named('member') }] }),
    doc('The type says what the text has to look like'),
    h.record('User', [{ ...param('name', tString), ...named('userName') }, param('tags', T('List', tString)), role].filter(Boolean), notes ? { notes: [note('Table', str('users'))] } : {}),
    fn('readUser', [param('text', tString)], tRead, [call('jsonRead', id('text'))]),
    fn('show', [param('found', tRead)], null, show),
    ...h.entry(texts.map((x) => call('show', call('readUser', str(x))))),
  ].filter(Boolean);
}
/** What a field of a sample is called in JSON, without a note. */
function memberKey(name, cfg) {
  const own = cfg.fieldPrivacy === 'each' ? functionName(name, 'pub', cfg) : name;
  return cfg.fieldSpelling === 'same' ? own : name;
}
function formatsOutput(cfg) {
  const notes = hasNotes(cfg), several = cfg.dataModel === 'adt' || cfg.variants !== 'none';
  const key = (name) => memberKey(name, cfg), name = notes ? 'userName' : key('name');
  const level = `"${key('level')}":3`, member = notes ? 'member' : 'Member';
  const role = !several ? '' : `,"${key('role')}":${cfg.shapeTag === 'outer' ? `{"${member}":{${level}}}` : `{"type":"${member}",${level}}`}`;
  return [
    `{"${name}":"Ada","${key('tags')}":["math","code"]${role}}`, `${key('tags')}[0]: expected a string, got 1`,
    cfg.extraField === 'error' ? '`nobody` is no field of User' : `\`${name}\` is missing`,
  ];
}

const BUILDERS = { formats: formatsProgram, bytes: bytesProgram, user: userProgram, fib: fibProgram, values: valuesProgram, data: dataProgram, pipeline: pipelineProgram, async: asyncProgram, crash: crashProgram, flow: flowProgram, docs: docsProgram };

/** What each sample prints. The ones about values and crashes depend on the design. */
const EXPECTED_OUTPUT = {
  user: ['Hello, Ada <ada@example.dev>', 'Hello, Linus <no email>', 'Error: user not found'],
  pipeline: ['76', '93', '100', '84', 'Total: 353'],
  flow: ['A C invalid', '0 Ada', '1 Linus', '[2, 4, 6]', '6 fast', 'Found 2 3'],
  async: ['/api/v1/health 200', '/api/v1/ready 200'],
  docs: ['30', '27'],
  project: ['Hello, Ada!', 'Hello, Linus!', 'Hello, stranger!', 'Done!'],
};
const recursionOutput = (cfg) => ['fibonacci(10) = 55', ...(takesListsApart(cfg) ? ['largest = 9'] : [])];
export const expectedOutput = (sampleId, cfg) => EXPECTED_OUTPUT[sampleId] ?? (sampleId === 'fib' ? recursionOutput(cfg) : null) ?? { formats: formatsOutput, bytes: bytesOutput, values: valuesOutput, data: dataOutput, crash: crashOutput }[sampleId](cfg);

/** The complete tree for one single-file sample. */
export const buildProgram = (sampleId, cfg) => finishProgram(BUILDERS[sampleOf(sampleId).id](cfg), cfg);
