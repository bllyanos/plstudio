import { changeState, build, finishProgram, importing } from './nodes.js';
import { helpers } from './programs.js';
import { printProgram } from './printer.js';
import { convertName } from './naming.js';
import { applies, hasCLibraries, repliesLater, fieldOf, hasPatterns, LOOP_ITEM } from './schema.js';
import { endsWithState, hasSupervisors, marksFields, newWord, nullLiteral, repliesAnytime, setsNextState, templateMark } from './lexer.js';
import { Bytes, Char, float } from './values.js';
import { localRef } from './project.js';
import { EDITION, LANGUAGE_VERSION, PROJECT, commands, formatFile, lockFile, packageRef, solve } from './packages.js';

/**
 * Short programs that show what one option does to the source. They go through the
 * same printer as the samples, so an option previews in the language as designed so far.
 */
const { N, T, make, joinTwo, pFields, id, num, str, nil, list, lambda, call, method, bin, pipe, iff, print, comment, letb, letMany, param, fn, versions, pBind, pLit, pWild, pWhole, pOr, pJoin, pBytes, unit, note, pList, leadsTo, addressIn, spawn, tell, handler, child, supervisor, ret, doc, moduleDoc, text } = build;
const Int = T('Int'), Str = T('String');
const twice = (body) => fn('double', [param('n', Int)], Int, body);
/** Shown with a block over several lines, whatever the short form is. */
const spread = (nodes) => ({ long: true, nodes });
const signature = (...nodes) => ({ long: true, heads: true, nodes });

/** Patterns with results, wherever this language has them first: branches, versions of a function or messages. */
function cases(c, name, type, rows) {
  if (c.matching !== 'if_only') return [N('Match', { subject: id(name), arms: rows.map(([pattern, value, when]) => ({ pattern, ...(when && { when }), body: [value] })) })];
  if (c.fnClauses === 'clauses') return [versions('pick', [param(name, type)], rows[0][1].type === 'Str' ? Str : Int, rows.map(([pattern, value, when]) => [[pattern], value, when]))];
  return [N('Receive', { arms: rows.map(([pattern, value, when]) => ({ pattern, ...(when && { when }), body: [print(value)] })) })];
}

/** A value of a declared type. Where classes have a word for that, it is there. */
const object = (c, name, fields) => ({ ...make(name, fields), ...(newWord(c) !== 'none' && { made: newWord(c) }) });
const point = (c, x = num(1), y = num(2)) => object(c, 'Point', { x, y });
const pointFields = (more = {}) => [param('x', Int), { ...param('y', Int), ...more }];
const takeApart = (names, pattern, value) => N('Let', { names, mutable: false, ann: null, pattern, value });
/** An expression, and below it what comes out. */
/** Says which file an example is in. */
const testFile = (c) => comment({ beside: `src/math.${c.ext}`, file: `src/math_test.${c.ext}`, folder: `tests/math_test.${c.ext}` }[c.testPlace]);
const gives = (c, node, result) => plain(`${printProgram(finishProgram([node], c), { ...c, semicolons: 'optional' }).trim()}\n${result}`);
const areaOf = () => fn('area', [param('w', Int)], Int, [num(0)]);
/** A description, without what it describes. */
const described = (c, text, more) => { const node = doc(text, more); return printProgram(finishProgram([node], c), c).trim(); };
const shape = () => N('TypeDecl', { kind: 'adt', name: 'Shape', vis: 'plain', variants: [{ name: 'Circle', fields: [param('r', Int)] }, { name: 'Square', fields: [param('w', Int)] }] });

const SPECIMENS = {
  target: (c) => plain({
    js: 'const area = (w) => w * 2;', go: 'func area(w int64) int64 {\n    return w * 2\n}', rust: 'fn area(w: i64) -> i64 {\n    w * 2\n}',
    c: 'int64_t area(int64_t w) {\n    return w * 2;\n}', erlang: 'area(W) -> W * 2.',
  }[c.target]),
  blocks: () => [iff(id('ready'), [call('start')])],
  semicolons: () => [letb('x', num(1)), letb('y', num(2))],
  comments: () => [comment('Explain why, not what')],
  naming: () => [call('greetUser', id('firstName'))],
  varKeyword: (c, h) => [letb('limit', num(10)), h.canMutate && letb('count', num(0), null, true)],
  mutability: (c, h) => (h.canMutate
    ? [letb('count', num(0), null, true), N('Assign', { target: id('count'), value: num(1) })]
    : [letb('count', num(0)), letb('more', bin('+', id('count'), num(1)))]),
  rebinding: (c) => [letb('n', num(1)), {
    shadow: iff(id('ready'), [letb('n', num(2))]), block: letb('n', bin('+', id('n'), num(1))), forbid: letb('more', bin('+', id('n'), num(1))),
  }[c.rebinding], c.rebinding === 'shadow' && comment('n is 1 again')],
  unusedName: (c) => plain({ warn: 'warning: `n` is never used', error: 'error: `n` is never used', allow: '' }[c.unusedName]),
  assignOp: () => [letb('count', num(1))],
  nullSafety: (c, h) => [
    letb('nick', nil(), h.optional(Str)),
    c.nullSafety === 'option' ? print(method(id('nick'), 'unwrapOr', str('none')))
      : c.nullSafety === 'nullable' ? print(bin('??', id('nick'), str('none')))
        : iff(bin('!=', id('nick'), nil()), [print(id('nick'))]),
  ],
  inference: () => [twice([letb('sum', bin('+', id('n'), id('n')), Int), id('sum')])],
  typeSyntax: () => signature(fn('area', [param('w', Int), param('h', Int)], Int, [num(0)])),
  generics: (c) => signature(c.generics === 'none' ? fn('larger', [param('a', Int), param('b', Int)], Int, [num(0)]) : generic(c)),
  intOverflow: (c) => plain({ checked: '9223372036854775807 + 1\ncrash', wrap: '9223372036854775807 + 1\n-9223372036854775808', big: '9223372036854775807 + 1\n9223372036854775808' }[c.intOverflow]),
  intSizes: (c) => [letb('age', c.intSizes === 'sized' ? call('U8', num(36)) : num(36))],
  intRounding: (c) => gives(c, bin('%', num(-7), num(2)), c.intRounding === 'down' ? '1' : '-1'),
  numberMix: (c) => [letb('pay', bin('*', c.numberMix === 'explicit' ? call('toFloat', id('hours')) : id('hours'), id('rate')))],
  floatZero: (c) => plain(`1.0 / 0.0\n${c.floatZero === 'infinity' ? 'inf' : 'crash'}`),
  decimals: (c) => [c.decimals === 'builtin' ? letb('price', call('Decimal', str('4.10'))) : letb('cents', num(410))],
  concat: (c) => [letb('name', joinTwo(c, id('first'), id('last')))],
  charType: (c) => [letb('initial', c.charType === 'char' ? N('Char', { value: new Char('A') }) : str('A'))],
  textAccess: (c) => [letb('initial', N('Index', { object: c.textAccess === 'direct' ? id('name') : call('chars', id('name')), index: num(0) }))],
  rawText: (c) => plain(c.rawText === 'prefix' ? 'path = r"C:\\new"' : 'path = "C:\\\\new"'),
  htmlText: (c) => { const m = templateMark(c), name = m ? `${m}name}` : 'Ada'; return plain(c.htmlText === 'prefix' ? `page = html"<p>${name}</p>"` : `page = "<p>${m ? `${m}escape(name)}` : name}</p>"`); },
  stdlibNames: () => [print(str('Hello'))],
  libraryCalls: () => [letb('count', method(id('scores'), 'length'))],
  bytesType: (c) => [letb('start', c.bytesType === 'own' ? N('Bytes', { value: new Bytes([80, 78, 71]) }) : list(num(80), num(78), num(71)))],
  division: (c) => plain(`7 / 2\n${c.division === 'int' ? '3' : '3.5'}`),
  interpolation: () => [print(text('Hi ', { ...id('name'), text: true }))],
  textUnit: (c) => plain(`length("\ud83d\udc4b\ud83c\udffd")\n${{ grapheme: 1, codepoint: 2, byte: 8 }[c.textUnit]}`),
  callStyle: (c) => [letb('box', c.callStyle === 'named' ? { ...call('area', num(3), num(2)), names: ['w', 'h'] } : call('area', num(3), num(2)))],
  fnKeyword: () => signature(fn('area', [param('w', Int)], Int, [num(0)])),
  fnClauses: (c, h) => [c.fnClauses === 'clauses'
    ? versions('size', [param('n', Int)], Str, [[[pLit(0)], str('none')], [[pLit(1)], str('one')], [[pWild()], str('many')]])
    : fn('size', [param('n', Int)], Str, [h.branch(id('n'), [[0, str('none')], [1, str('one')]], [str('many')])])],
  shortFn: () => [fn('area', [], Int, [bin('*', num(3), num(2))])],
  lambda: () => [
    letb('inc', lambda(['n'], bin('+', id('n'), num(1)))),
    letb('grow', lambda(['n'], [letb('more', bin('+', id('n'), num(1))), bin('*', id('more'), num(2))])),
  ],
  lambdaParts: (c, h) => {
    const cost = (name) => (c.lambdaParts === 'tuple' ? N('Lambda', { params: ['sum', LOOP_ITEM], parts: [N('Let', { names: [name, 'price'], value: id(LOOP_ITEM) })], body: bin('+', id('sum'), id('price')) })
      : lambda(['sum', 'item'], [letMany([name, 'price'], id('item')), bin('+', id('sum'), id('price'))]));
    return [letb('total', h.send(id('stock'), 'reduce', num(0), cost('_')))];
  },
  armGuard: (c) => {
    const positive = bin('>', id('n'), num(0));
    return cases(c, 'n', Int, c.armGuard === 'none' ? [[pBind('n'), iff(positive, [str('up')], [str('down')])]] : [[pBind('n'), str('up'), positive], [pWild(), str('down')]]);
  },
  listPattern: (c) => cases(c, 'items', T('List', Int), [[pList([]), num(0)], [pList([pBind('first')], pBind('rest')), id('first')]]),
  joinPattern: (c) => cases(c, 'line', Str, c.joinPattern === 'join'
    ? [[pJoin('GET ', pBind('path')), id('path')], [pWild(), str('')]]
    : [[pBind('line'), iff(call('startsWith', id('line'), str('GET ')), [str('get')], [str('')])]]),
  bytesPattern: (c) => cases(c, 'data', T('Bytes'), c.bytesPattern === 'typed'
    ? [[pBytes([[pBind('size'), unit('U16')], [pBind('text'), unit('Bytes', id('size'))]], pWild()), id('text')], [pWild(), id('data')]]
    : [[pBind('data'), call('bytesSlice', id('data'), num(2), num(5))]]),
  wholePattern: (c) => {
    const known = c.wholePattern === 'none' ? pList([pBind('first')], pWild()) : pWhole(pList([pBind('first')], pWild()), 'all');
    return cases(c, 'items', T('List', Int), [[pList([]), num(0)], [known, c.wholePattern === 'none' ? id('first') : bin('+', id('first'), call('len', id('all')))]]);
  },
  orPattern: (c) => cases(c, 'code', Int, c.orPattern === 'or'
    ? [[pOr(pLit(200), pLit(204)), str('fine')], [pWild(), str('failed')]]
    : [[pLit(200), str('fine')], [pLit(204), str('fine')], [pWild(), str('failed')]]),
  returnStyle: () => spread([twice([bin('*', id('n'), num(2))])]),
  returnArrow: () => signature(fn('area', [param('w', Int)], Int, [num(0)])),
  pipeOp: (c) => [c.pipeOp === 'enabled'
    ? pipe(id('scores'), call('filter', id('passed')), call('map', id('curve')))
    : method(method(id('scores'), 'filter', id('passed')), 'map', id('curve'))],
  matching: (c, h) => [h.branch(id('code'), [[0, print(str('ok'))]], [print(str('failed'))])],
  loops: (c, h) => [h.countLoop('n', 1, 3, [print(id('n'))], 'print')],
  dataModel: (c, h) => [c.dataModel === 'adt' ? shape() : h.record('Circle', [param('r', Int)], { vis: 'plain', ...(c.dataModel === 'class_oop' && c.inheritance !== 'none' && { parent: 'Shape' }) })],
  methodPlace: (c, h) => h.withMethod('Square', [param('w', Int)], null, { name: 'area', ret: Int, body: [bin('*', N('Field', { object: id(h.own), name: 'w' }), N('Field', { object: id(h.own), name: 'w' }))] }, { vis: 'plain' }),
  inheritance: (c, h) => signature(...(c.inheritance === 'none' ? [h.promise('Shape', 'area', Int)] : [h.record('Shape', [], { vis: 'plain', open: c.inheritance === 'marked' })]), h.record('Circle', [], { vis: 'plain', ...(c.inheritance === 'none' ? { traits: ['Shape'] } : { parent: 'Shape' }) })),
  newWord: (c) => [letb('start', point(c))],
  productForm: (c, h) => [h.record('Point', pointFields(), { vis: 'plain' })],
  traits: (c) => (c.traits === 'none' ? signature(...['User', 'Order'].map((name) => fn(`describe${name}`, [param(name.toLowerCase(), T(name))], Str, [str('')]))) : [
    N('TraitDecl', { name: 'Show', vis: 'plain', methods: [fn('show', [param('value', T('Self'))], Str, null, { vis: 'plain' })] }),
    N('ImplDecl', { trait: 'Show', target: 'User', methods: [fn('show', [param('user', null)], Str, [N('Field', { object: id('user'), name: 'name' })], { vis: 'plain', bare: true })] }),
    print(N('Call', { callee: N('Path', { module: 'Show', name: 'show' }), args: [id('ada')] })),
  ]),
  variants: (c, h) => (c.variants === 'none' ? signature(h.promise('Shape', 'area', Int), h.record('Circle', [], { vis: 'plain' }), h.record('Square', [], { vis: 'plain' })) : [shape()]),
  shapeForm: (c, h) => [h.record('Circle', [param('r', Int)], { vis: 'plain' }), N('TypeDecl', { kind: 'adt', name: 'Shape', vis: 'plain', variants: c.shapeForm === 'own'
    ? [{ name: 'Round', fields: [param('circle', T('Circle'))] }, { name: 'Dot', fields: [] }]
    : ['Circle', 'Dot'].map((name) => ({ name, fields: [] })) })],
  typeAlias: (c) => (c.typeAlias === 'none' ? plain('') : [
    c.typeAlias !== 'distinct' && N('AliasDecl', { name: 'Names', vis: 'plain', to: T('List', Str) }),
    c.typeAlias !== 'alias' && N('TypeDecl', { kind: 'adt', distinct: true, name: 'UserId', vis: 'plain', variants: [{ name: 'UserId', fields: [param('value', Int)] }] }),
  ]),
  construct: (c) => [letb('start', point(c)), hasPatterns(c) && takeApart(['x', 'y'], pFields('Point', { x: pBind('x'), y: pBind('y') }), id('start'))],
  fieldNames: (c) => [N('TypeDecl', { kind: 'adt', name: 'Shape', vis: 'plain', variants: [{ name: 'Rect', fields: [param('w', Int), param('h', Int)] }] }),
    letb('shape', c.fieldNames === 'shapes' ? N('Call', { callee: id('Rect'), args: [num(3), num(4)] }) : N('Construct', { name: 'Rect', args: [{ name: 'w', value: num(3) }, { name: 'h', value: num(4) }] }))],
  fieldShorthand: (c) => [letb('start', point(c, id('x'), id('y')))],
  fieldRest: () => [takeApart(['x'], pFields('Point', { x: pBind('x'), y: pWild() }), id('start'))],
  fieldDefaults: (c, h) => [h.record('Point', pointFields({ default: num(0) }), { vis: 'plain' }), letb('start', point(c, num(1), c.fieldDefaults === 'on' ? null : num(0)))],
  fieldChange: (c, h) => [marksFields(c) && h.record('Point', pointFields({ mutable: true }), { vis: 'plain' }), letb('start', point(c), null, !marksFields(c)), N('Assign', { target: N('Field', { object: id('start'), name: 'y' }), value: num(5) })],
  copying: (c) => [letb('b', id('a'), null, !marksFields(c)), N('Assign', { target: N('Field', { object: id('b'), name: 'x' }), value: num(5) }), comment(c.copying === 'copy' ? 'a.x is unchanged' : 'a.x is 5 as well')],
  equality: (c) => gives(c, bin('==', point(c), point(c)), String(c.equality === 'content')),
  loopParts: (c, h) => [c.loopParts === 'tuple'
    ? N('ForIn', { name: LOOP_ITEM, iter: id('scores'), body: [N('Let', { names: ['name', 'score'], value: id(LOOP_ITEM) }), print(id('name'), id('score'))] })
    : N('ForIn', { name: 'pair', iter: id('scores'), body: [N('Let', { names: ['name', 'score'], value: id('pair') }), print(id('name'), id('score'))] })],
  nothing: (c) => plain(c.nothing === 'void' ? 'Result[Void, String]   Ok()' : 'Result[Unit, String]   Ok(())'),
  openFiles: (c) => plain(c.openFiles === 'actor' ? 'call ReadLine on file' : 'files.readLine(file)'),
  ordering: (c, h) => [letb('sorted', c.ordering === 'fields' ? h.send(id('points'), 'sort') : h.send(id('points'), 'sortBy', lambda(['p'], N('Field', { object: id('p'), name: 'x' }))))],
  fieldPrivacy: (c, h) => [h.record('User', [param('name', Str), { ...param('password', Str), vis: 'priv' }], { ...(c.fieldPrivacy === 'type' && { opaque: true }) })],
  sets: (c) => [letb('seen', c.sets === 'builtin' ? call('set', list(num(3), num(5))) : N('Map', { entries: [3, 5].map((n) => ({ key: num(n), value: N('Bool', { value: true }) })) }))],
  visibility: () => signature(fn('open', [], null, [num(0)], { vis: 'pub' }), fn('reset', [], null, [num(0)], { vis: 'priv' })),
  update: (c) => [letb('sale', N('Update', { object: id('tea'), ctor: 'Item', ...(newWord(c) !== 'none' && { made: newWord(c) }), changes: [{ name: 'price', value: num(3) }], fields: ['name', 'price'] }))],
  maps: () => [letb('stock', N('Map', { entries: [{ key: str('tea'), value: num(3) }] }))],
  indexing: (c, h) => { const found = N('Index', { object: id('items'), index: num(9) }); return [letb('last', c.indexing === 'optional' ? h.ifAny(found, num(0)) : found)]; },
  cleanup: (c) => {
    const open = call('open', id('path')), use = call('send', id('file')), close = call('close', id('file'));
    return { defer: [letb('file', open), N('Defer', { value: close }), use], block: [N('Using', { name: 'file', value: open, body: [use] })], scope: [letb('file', open), use], manual: [letb('file', open), use, close] }[c.cleanup];
  },
  memory: (c, h) => [letb('page', call('load')), call('show', h.borrow(id('page'))), c.memory === 'manual' && call('free', id('page'))],
  errors: (c) => (c.errors === 'result' ? [letb('user', N('Propagate', { value: call('findUser', num(7)) }))]
    : c.errors === 'multi_return' ? [letMany(['user', 'err'], call('findUser', num(7)))]
      : [N('Try', { body: [call('findUser', num(7))], name: 'e', handler: [print(id('e'))] })]),
  elseIf: () => [iff(bin('>', id('n'), num(9)), [call('high')], iff(bin('>', id('n'), num(4)), [call('mid')], [call('low')]))],
  conditional: (c, h) => [letb('pace', h.choose(bin('>', id('n'), num(9)), str('slow'), str('fast')))],
  guards: (c, h) => [h.leaveUnless(bin('>=', id('n'), num(0)), bin('<', id('n'), num(0)), [ret(str('invalid'))])],
  rangeSyntax: (c, h) => [letb('days', h.range(1, 3))],
  comprehension: (c, h) => [letb('doubled', h.collect('n', id('items'), bin('*', id('n'), num(2))))],
  forever: () => [N('Loop', { body: [iff(call('finished'), [N('Break')])] })],
  loopExit: (c, h) => {
    const labeled = c.loopExit === 'labeled';
    const loop = (name, body) => (h.canLoop ? h.countLoop(name, 1, 3, body) : N('Loop', { body }));
    const inner = loop('col', [iff(call('found'), [N('Break', labeled ? { label: 'rows' } : {})])]);
    return [{ ...loop('row', [inner]), ...(labeled && { label: 'rows' }) }];
  },

  concurrency: (c) => (c.concurrency === 'async_await' ? [letb('page', N('Await', { value: call('load') }))]
    : c.concurrency === 'csp_channels' ? [spawn(call('load', id('out'))), letb('page', N('ChanRecv', { channel: id('out') }))]
      : [tell(id('counter'), call('Add', num(1)))]),
  actorState: (c) => [counter([add(c), take(c)])],
  delegation: (c) => [N('ServerDecl', { name: 'Reports', vis: 'plain', params: [], state: [{ name: 'started', ann: Int, value: num(0) }], handlers: [
    handler(c.handlers === 'split' ? 'call' : 'on', 'Report', [param('id', Int)], Str, [
      N('Finish', { value: call('buildReport', id('id')), delegated: c.delegation === 'delegate', changes: [{ name: 'started', value: bin('+', id('started'), num(1)) }] }),
    ]),
  ] })],
  laterReplies: (c) => {
    const later = repliesLater(c);
    return [N('ServerDecl', { name: 'Door', vis: 'plain', params: [], state: later ? [{ name: 'waiting', ann: T('List', T('Caller', Str)), value: N('List', { items: [] }) }] : [{ name: 'word', ann: T('Option', Str), value: id('None') }], handlers: [
      { ...handler(c.handlers === 'split' ? 'call' : 'on', 'Enter', [], later ? Str : T('Option', Str), [
        later ? N('Finish', { value: null, changes: [{ name: 'waiting', value: bin('+', id('waiting'), N('List', { items: [id('caller')] })) }] }) : id('word'),
      ]), ...(later && { from: 'caller' }) },
    ] })];
  },
  startHandler: (c) => {
    const on = c.startHandler === 'on';
    const later = (ms) => N('Tell', { ...tell(id('self'), call('Tick')), delay: num(ms) });
    return [N('ServerDecl', { name: 'Clock', vis: 'plain', params: [], state: [{ name: 'ticks', ann: Int, value: num(0) }], handlers: [
      on && handler('on', 'Start', [], null, [later(10)]),
      handler('on', 'Tick', [], null, [later(10), changeState(c, 'ticks', bin('+', id('ticks'), num(1)))]),
    ].filter(Boolean) })];
  },
  takenNames: (c) => [{ ...spawn(call('User', num(1)), addressIn(c, 'users', 'user:1')), ...(c.takenNames === 'unless' && { unlessTaken: true }) }],
  nodeNames: (c) => [N('RegistryDecl', { name: 'users', ann: T('User'), ...(c.nodeNames === 'across' && { across: true }) })],
  actorForm: (c) => (c.actorForm === 'server' ? [counter([add(c), total(c)])]
    : [N('ActorDecl', { name: 'Counter', vis: 'plain', messages: [{ name: 'Add', params: [param('n', Int)] }], body: [N('Receive', { arms: [{ pattern: { type: 'PCtor', name: 'Add', args: [{ type: 'PBind', name: 'n' }] }, body: [print(id('n'))] }] })] })]),
  protocol: (c) => [
    c.actorAddress === 'registry' && N('RegistryDecl', { name: 'users', ann: T('User') }),
    c.actorForm === 'process' && c.protocol === 'checked' && N('ActorDecl', { name: 'User', vis: 'plain', messages: [{ name: 'Rename', params: [param('to', Str)] }], body: [N('Receive', { arms: [{ pattern: { type: 'PCtor', name: 'Rename', args: [{ type: 'PBind', name: 'to' }] }, body: [print(id('to'))] }] })] }),
    tell(c.actorAddress === 'registry' ? addressIn(c, 'users', 'user:1') : id('user'), call('Renam', str('Ada'))),
    comment(c.protocol === 'checked' ? 'Does not compile: User accepts Rename' : 'Compiles, and fails at runtime'),
  ],
  messageTypes: (c) => [N('ProtocolDecl', { name: 'Store', vis: 'plain', messages: [
    { kind: c.handlers === 'split' ? 'call' : 'on', name: 'First', params: [param('of', T('List', c.messageTypes === 'generic' ? T('A') : Int))], ret: c.messageTypes === 'generic' ? T('A') : Int, ...(c.messageTypes === 'generic' ? { typeParams: [{ name: 'A', bounds: [] }] } : {}) },
  ] })],
  protocols: (c) => {
    const kind = c.handlers === 'split' ? 'cast' : 'on';
    return c.protocols === 'none' ? [comment('An address has the type of one server')] : [
      N('ProtocolDecl', { name: 'Receiver', vis: 'plain', messages: [{ kind, name: 'Received', params: [param('data', Str)], ret: null }] }),
      fn('greet', [param('to', leadsTo(c, 'Receiver'))], null, [tell(id('to'), call('Received', str('hello')))]),
    ];
  },
  messageSyntax: (c) => [tell(id('counter'), call('Add', num(1))), c.actorForm === 'server' && letb('total', N('Ask', { target: id('counter'), message: call('Total') }))],
  emptyMessage: () => [letb('total', N('Ask', { target: id('counter'), message: call('Total') }))],
  messageWords: (c) => [
    tell(id('counter'), call('Add', num(1))), letb('total', N('Ask', { target: id('counter'), message: call('Total') })),
    ...(c.messageWords === 'on' && c.pipeOp === 'enabled' ? [letb('more', N('Ask', { target: { ...tell(id('counter'), call('Add', num(2))), gives: true }, message: call('Total') }))] : []),
  ],
  actorAddress: (c) => {
    const restarts = (c.onCrash === 'restart' || hasSupervisors(c)) && comment(c.actorAddress === 'pid' ? 'Stale after a restart' : 'Survives a restart');
    if (c.actorAddress === 'registry') {
      const user = addressIn(c, 'users', 'user:1');
      return [N('RegistryDecl', { name: 'users', ann: T('User') }), spawn(call('User', num(1)), user), restarts, tell(user, call('Rename', str('Ada')))];
    }
    return [
      c.actorAddress === 'name' ? spawn(call('User', num(1)), 'user') : letb('user', spawn(call('User', num(1))), leadsTo(c, 'User')),
      restarts, tell(id('user'), call('Rename', str('Ada'))),
    ];
  },
  onCrash: (c) => (c.onCrash === 'supervisor' ? [supervisor('App', 'one', [child(call('Store'), c.actorAddress === 'registry' ? addressIn(c, 'stores', 'store:1') : 'store'), child(call('Mailer'), null, 'transient')], { vis: 'plain' })] : plain('')),
  monitoring: (c) => (c.monitoring === 'none' ? plain('') : [N('Monitor', { value: id('worker') }), c.monitoring === 'both' && N('Link', { value: id('worker') })]),
  addressKind: (c) => (c.addressKind === 'as' ? [letb('guest', call('addressAs', id('who'), id('Guest')))] : [letb('same', bin('==', id('who'), id('guest')))]),
  tasks: (c) => (c.tasks === 'none' ? [letb('page', N('Ask', { target: id('loader'), message: call('Load') }))]
    : [letb('page', call('taskAsync', lambda([], call('load')))), letb('found', call('taskAwait', id('page')))]),
  sharedTables: (c) => (c.sharedTables === 'none' ? [letb('rate', N('Ask', { target: id('rates'), message: call('Get', str('USD')) }))]
    : [call('tablePut', id('rates'), str('USD'), num(16500)), letb('rate', call('tableGet', id('rates'), str('USD')))]),
  askTimeout: (c) => [letb('total', N('Ask', { target: id('counter'), message: call('Total'), ...(c.askTimeout === 'limit' && { limit: num(100) }) }))],
  askResult: (c, h) => { const { before, value } = h.answer('found', N('Ask', { target: id('counter'), message: call('Total') })); return [...before, letb('total', value)]; },

  moduleUnit: (c) => plain({
    file: `src/users.${c.ext}`, directory: `src/users/find.${c.ext}\nsrc/users/save.${c.ext}`, declared: `src/users.${c.ext}\n${printProgram(finishProgram([N('Module', { name: 'users' })], c), c).trim()}`,
  }[c.moduleUnit]),
  importStyle: (c) => { const users = importing(c, localRef(c, 'users'), 'users', 'find'); return [users.node, users.use('find', num(7))]; },
  resolution: (c) => [importing(c, localRef(c, 'users'), 'users', 'find').node],

  programEnd: (c) => (c.programEnd === 'exit' && c.concurrency === 'actors' ? [comment('A service runs forever'), call('sleep', id('infinity'))] : plain('')),

  entryPoint: (c) => (c.entryPoint === 'main' ? [fn('main', [], null, [print(str('Hi'))], { vis: 'plain' })] : [print(str('Hi'))]),

  manifest: (c) => ({
    toml: plain('[dependencies]\ngreetings = "1.4.0"'),
    json: plain('"dependencies": {\n  "greetings": "1.4.0"\n}'),
    code: [call('depend', str('greetings'), str('1.4.0'))],
    none: [importing(c, packageRef(c, PROJECT, 'greetings'), 'greetings', 'greet').node],
  }[c.manifest]),
  registry: (c) => plain(packageRef({ ...c, manifest: 'none' }, PROJECT, 'greetings').split('@')[0]),
  versioning: (c) => plain(solve(c).packages.map((p) => `${p.name} ${p.version}`).join('\n')),
  lockfile: (c) => plain(lockFile(c)?.text.split('\n').map((l) => l.slice(0, 26)).join('\n') ?? ''),
  depStore: (c) => plain(solve(c).packages[0].dir),

  toolchain: (c) => { const { run, test, format } = commands(c); return plain([run(`src/main.${c.ext}`), test, format].filter(Boolean).join('\n')); },
  testing: (c) => ({
    blocks: [testFile(c), N('Test', { name: 'adds', body: [call('assert', bin('==', call('add', num(1), num(2)), num(3)))] })],
    functions: [testFile(c), fn('testAdd', [], null, [call('assert', bin('==', call('add', num(1), num(2)), num(3)))], { vis: 'plain' })],
    none: plain(''),
  }[c.testing]),
  formatter: (c) => plain(formatFile(c)?.text ?? commands(c).format ?? ''),
  editor: (c) => plain(commands(c).editor ?? `${c.ext}.syntax.json`),
  docComments: (c) => plain(described(c, 'The area of a shape')),
  docModule: (c) => plain(c.docModule === 'none' ? '' : printProgram(finishProgram([moduleDoc('Sizes of shapes'), areaOf()], c), c).split('\n').slice(0, 3).join('\n')),
  docFormat: (c) => plain(described(c, c.docFormat === 'markdown' ? 'The size, **never** below `0`' : 'The size, never below 0')),
  docParams: (c) => plain(described(c, 'The size', { params: [{ name: 'w', about: 'how wide it is' }], returns: 'the area' })),
  docExamples: (c) => plain(described(c, 'The size', { example: [call('area', num(3)), num(6)] })),
  docMissing: (c) => plain({ allow: '', warn: 'warning: `area` has no doc comment', error: 'error: `area` has no doc comment' }[c.docMissing]),
  docOutput: (c) => plain({ site: 'docs/index.html', markdown: 'docs/shapes.md', editor: '' }[c.docOutput]),

  decoding: (c) => plain({ types: '{"name": "Ada"}\nOk(User(name: "Ada"))', tree: '{"name": "Ada"}\nOk(Object({"name": Text("Ada")}))', none: '' }[c.decoding]),
  missingField: (c) => plain(`{"name": "Ada"}\n${c.missingField === 'option' ? 'Ok(User(name: "Ada", email: None))' : 'Err("`email` is missing")'}`),
  extraField: (c) => plain(`{"name": "Ada", "age": 36}\n${c.extraField === 'ignore' ? 'Ok(User(name: "Ada"))' : 'Err("`age` is no field of User")'}`),
  fieldSpelling: (c) => plain(`{"${{ same: convertName('lastSeen', c.naming), camel: 'lastSeen', snake: 'last_seen' }[c.fieldSpelling]}": 3}`),
  shapeTag: (c) => plain(c.shapeTag === 'outer' ? '{"Circle": {"r": 2}}' : '{"type": "Circle", "r": 2}'),
  annotations: (c, h) => [
    c.annotations === 'typed' && N('AnnotationDecl', { name: 'Column', vis: 'plain', params: [param('name', Str)] }),
    h.record('User', [{ ...param('name', Str), ...(c.annotations === 'typed' && { notes: [note('Column', str('user_name'))] }) }], { vis: 'plain' }),
  ],
  fieldValues: (c) => plain(c.fieldValues === 'typed' ? 'equals(User.age, 36)' : 'equals("age", 36)'),
  reflection: (c) => plain({ build: 'reflection.fields(User)\nreflection.build(User, values)', read: 'reflection.fields(User)', none: '' }[c.reflection]),

  stdlib: (c, h) => { const { imports, use } = h.library('http', 'httpGet'); return [...imports, letb('page', use('httpGet', str('/news')))]; },
  ffi: (c) => (c.ffi === 'none' ? plain('') : hasCLibraries(c) ? [
    N('CLibraryDecl', { library: 'libm.so.6', runs: 'here', types: [], functions: [{ name: 'cos', params: [param('x', T('Float'))], ret: T('Float') }, { name: 'fraction', symbol: 'frexp', params: [param('x', T('Float')), param('exponent', T('Out', T('I32')))], ret: T('Float') }] }),
    letb('parts', call('fraction', N('Num', { value: float(10) }))),
  ] : [N('ExternDecl', { name: 'strlen', vis: 'plain', params: [param('text', Str)], ret: Int }), letb('n', call('strlen', str('tea')))]),
  metaprogramming: (c) => ({
    none: plain(''),
    macros: [N('MacroDecl', { name: 'twice', params: ['job'], body: [id('job'), id('job')] }), N('MacroCall', { name: 'twice', args: [call('step')] })],
    comptime: [letb('table', N('Comptime', { value: call('primes', num(100)) }))],
  }[c.metaprogramming]),
  evolution: (c) => plain({ edition: `edition = "${EDITION}"`, stable: '', semver: `language = "${LANGUAGE_VERSION}"` }[c.evolution]),
};

/** File names, versions and commands: text that is not in the language itself. */
function plain(text) { return { plain: text }; }

/** `larger`, with whatever a generic function needs to compare. */
function generic(c) {
  const t = T('T');
  return fn('larger', [param('a', t), param('b', t), ...(c.bounds === 'none' ? [param('above', T('Function', t, t, T('Bool')))] : [])], t, [num(0)], { typeParams: [{ name: 'T', bounds: c.bounds === 'named' ? ['Ord'] : [] }] });
}

/** A small server for the actor options. */
const counter = (handlers, state = [{ name: 'count', ann: Int, value: num(0) }]) => N('ServerDecl', { name: 'Counter', vis: 'plain', params: [], state, handlers });
function add(c) {
  const value = bin('+', id('count'), id('n'));
  return handler(c.handlers === 'split' ? 'cast' : 'on', 'Add', [param('n', Int)], null, [changeState(c, 'count', value)]);
}
/** A call that changes the state too. */
function take(c) {
  const left = bin('-', id('count'), id('n'));
  const body = endsWithState(c) ? [N('Finish', { value: left, changes: [{ name: 'count', value: left }] })]
    : [changeState(c, 'count', left), repliesAnytime(c) ? N('Reply', { value: setsNextState(c) ? left : id('count') }) : setsNextState(c) ? left : id('count')];
  return handler(c.handlers === 'split' ? 'call' : 'on', 'Take', [param('n', Int)], Int, body);
}
const total = (c) => handler(c.handlers === 'split' ? 'call' : 'on', 'Total', [], Int, [repliesAnytime(c) ? N('Reply', { value: id('count') }) : id('count')]);

/** Top-level lines without the block that follows them. Parentheses are closed again. */
const headsOf = (code, lisp) => code.split('\n').filter((l) => /^[^\s})]/.test(l) && l !== 'end').map((l) => l.replace(/\s*(?:\{|:|\bdo)$/, '') + (lisp ? ')' : '')).join('\n');

function specimen(key, cfg) {
  const made = SPECIMENS[key](cfg, helpers(cfg));
  if (made.plain !== undefined) return made;
  const shown = made.long ? { ...cfg, shortFn: 'none' } : cfg;
  const code = printProgram(finishProgram((made.nodes ?? made).filter(Boolean), shown), shown).trim();
  return { code: made.heads ? headsOf(code, cfg.blocks === 'sexpr') : code };
}

/**
 * An example for every option of a field, or null when the options would look alike
 * (types in a dynamic language, say) and a description says more.
 * `code` is source in the language, `plain` any other text, which may be empty.
 * @returns {Map<string, {code: string} | {plain: string}> | null}
 */
export function specimensFor(key, cfg) {
  if (!SPECIMENS[key] || !applies(key, cfg)) return null;
  const out = new Map(fieldOf(key).options.map((o) => [o.value, specimen(key, { ...cfg, [key]: o.value })]));
  return new Set([...out.values()].map((s) => s.code ?? s.plain)).size > 1 ? out : null;
}
