/**
 * The single source of truth for every design decision the wizard offers.
 * UI, server validation, randomizer and exporters all read from here.
 */
import { LIBRARY_DESIGN } from './library/design.js';

export const DEFAULT_CONFIG = Object.freeze({
  name: 'Aether', ext: 'ae',
  paradigm: 'multi', execution: 'aot', backend: 'llvm', target: 'js', domain: 'general',
  blocks: 'braces', semicolons: 'optional', comments: 'slash', naming: 'camel',
  varKeyword: 'let', mutability: 'immutable_default', rebinding: 'shadow', unusedName: 'warn', unusedMark: 'underscore', assignOp: '=', nullSafety: 'option',
  typing: 'static', inference: 'local', typeSyntax: 'colon_suffix', compatibility: 'nominal', generics: 'angle', bounds: 'named',
  intSizes: 'one', intOverflow: 'checked', division: 'float', intRounding: 'zero', numberMix: 'auto', floatZero: 'crash', decimals: 'none',
  interpolation: 'none', concat: 'plus', textUnit: 'codepoint', charType: 'text', textAccess: 'direct', rawText: 'none', bytesType: 'list', htmlText: 'none',
  fnKeyword: 'fn', fnClauses: 'clauses', shortFn: 'block', lambda: 'fat', lambdaParts: 'none', returnStyle: 'implicit', returnArrow: 'arrow', callStyle: 'positional', pipeOp: 'enabled',
  matching: 'match', matchArrow: 'fat', armGuard: 'when', listPattern: 'bar', wholePattern: 'none', joinPattern: 'none', bytesPattern: 'none', elseIf: 'else_if', conditional: 'if_expr', guards: 'none',
  loops: 'for_in', rangeSyntax: 'inclusive', indexed: 'pair', loopParts: 'name', comprehension: 'none', forever: 'loop', loopExit: 'plain',
  dataModel: 'struct_trait', productForm: 'variant', traits: 'none', shapeForm: 'own', methodPlace: 'apart', inheritance: 'open', newWord: 'word', variants: 'enum',
  construct: 'braces', fieldNames: 'always', fieldShorthand: 'on', fieldRest: 'marked', fieldDefaults: 'on', update: 'spread', typeAlias: 'alias',
  openFiles: 'value', equality: 'content', ordering: 'none', nothing: 'unit', copying: 'share', fieldChange: 'variable', visibility: 'pub_keyword', fieldPrivacy: 'all',
  maps: 'call', sets: 'none', indexing: 'crash',
  moduleUnit: 'file', importStyle: 'qualified', resolution: 'relative', cycles: 'forbid', entryPoint: 'main',
  memory: 'gc', cleanup: 'defer', errors: 'result', unusedResult: 'error',
  concurrency: 'async_await', awaitStyle: 'prefix', channelOps: 'arrow',
  actorForm: 'server', handlers: 'split', protocol: 'checked', protocols: 'none', messageSyntax: 'operator', messageTypes: 'fixed', delegation: 'none', laterReplies: 'none', startHandler: 'none', takenNames: 'crash', nodeNames: 'own', messageWords: 'none', emptyMessage: 'parens', messageCalls: 'none', tasks: 'none', sharedTables: 'none', addressKind: 'none', actorAddress: 'ref', actorState: 'next', replyStyle: 'value', addressForm: 'call', mailbox: 'unbounded', onCrash: 'supervisor', superviseStyle: 'otp',
  monitoring: 'both', downStyle: 'message', askResult: 'crash', askTimeout: 'limit', lostMessage: 'drop', unknownMessage: 'crash',
  sharing: 'copy', scheduling: 'preempt', programEnd: 'wait',
  manifest: 'toml', registry: 'central', depStore: 'project', versioning: 'newest', lockfile: 'lock',
  toolchain: 'single', testing: 'blocks', testPlace: 'beside', formatter: 'canonical', editor: 'lsp',
  docComments: 'lines', docModule: 'top', docFormat: 'markdown', docParams: 'prose', docExamples: 'shown', docMissing: 'allow', docOutput: 'site',
  decoding: 'tree', missingField: 'option', extraField: 'ignore', fieldSpelling: 'same', shapeTag: 'type', annotations: 'none', reflection: 'none', fieldValues: 'none',
  stdlib: 'large', stdlibNames: 'global', stdlibImport: 'always', services: 'none', libraryCalls: 'value', ffi: 'extern', metaprogramming: 'none', evolution: 'edition',
});

const opt = (value, label, desc) => ({ value, label, desc });

const isActors = (c) => c.concurrency === 'actors';
const isServer = (c) => isActors(c) && c.actorForm === 'server';
/** The compiler knows which messages every actor accepts, and which actor an address leads to. */
export const checksMessages = (c) => isActors(c) && c.typing !== 'dynamic' && c.protocol === 'checked';
const canPromise = (c) => isServer(c) && checksMessages(c) && hasTypes(c) && c.inference !== 'full';
/** A list of messages can have a name, and every server that accepts them all fits. */
export const hasProtocols = (c) => canPromise(c) && c.protocols === 'shape';
const canShare = (c) => c.dataModel === 'adt' && hasTypes(c) && c.inference !== 'full';
/** Functions that every type can have its own version of: a trait lists them, and an `impl` has them for one type. */
export const hasTraits = (c) => canShare(c) && c.traits === 'impl';
const canImportLibrary = (c) => c.stdlibNames === 'modules' && c.importStyle === 'qualified' && c.blocks !== 'sexpr';
/** A file has to import the modules of the library that it uses. */
/** Whether tools can tell a description from any other comment. */
export const describes = (c) => c.docComments !== 'none';
const canRead = (c) => hasTypes(c) && c.typing === 'static' && c.inference !== 'full' && c.generics !== 'none' && c.returnArrow !== 'none' && c.stdlibNames === 'modules' && c.blocks !== 'sexpr' && c.errors === 'result' && c.nullSafety === 'option';
/** `json.read` makes a value of a declared type, and says what does not fit. */
export const readsTypes = (c) => canRead(c) && c.decoding === 'types';
const canNote = (c) => hasTypes(c) && c.blocks !== 'sexpr';
/** `@json.Name("userName")` stands before a type, a shape or a field. */
export const hasNotes = (c) => canNote(c) && c.annotations === 'typed';
/** The library for services is written in one design. What means something else there has to be the same, and how it is spelled does not matter. */
const NEEDED = ['naming', 'mutability', 'nullSafety', 'typing', 'compatibility', 'generics', 'bounds', 'intSizes', 'intOverflow', 'division', 'intRounding', 'numberMix', 'floatZero', 'decimals', 'charType', 'textUnit', 'textAccess', 'bytesType', 'fnClauses', 'returnStyle', 'matching', 'dataModel', 'productForm', 'shapeForm', 'traits', 'fieldDefaults', 'fieldNames', 'fieldPrivacy', 'equality', 'ordering', 'indexing', 'errors', 'concurrency', 'actorForm', 'handlers', 'actorState', 'actorAddress', 'addressForm', 'protocol', 'protocols', 'addressKind', 'messageCalls', 'messageTypes', 'emptyMessage', 'askTimeout', 'askResult', 'unknownMessage', 'lostMessage', 'onCrash', 'monitoring', 'downStyle', 'tasks', 'delegation', 'laterReplies', 'sharedTables', 'openFiles', 'nothing', 'cleanup', 'decoding', 'missingField', 'extraField', 'fieldSpelling', 'shapeTag', 'annotations', 'reflection', 'stdlib', 'stdlibNames', 'libraryCalls'];
const runsLibrary = (c) => NEEDED.every((key) => c[key] === LIBRARY_DESIGN[key]);
export const hasServices = (c) => c.services === 'built' && runsLibrary(c);
/** `User.age` is a value of its own, which says what kind of field it is. */
export const hasFieldValues = (c) => hasServices(c) && c.fieldValues === 'typed';
/** `html"<p>#{name}</p>"` is a piece of a page, in which a value is only ever text. */
export const writesHtml = (c) => hasServices(c) && c.htmlText === 'prefix';
export const importsLibrary = (c) => canImportLibrary(c) && c.stdlibImport === 'import';
/** A message can take any type, when types have parameters and are checked where they are declared. */
const canTakeAny = (c) => isServer(c) && checksMessages(c) && hasTypes(c) && c.inference !== 'full' && c.generics !== 'none' && c.bounds !== 'late' && c.blocks !== 'sexpr';
export const genericMessages = (c) => canTakeAny(c) && c.messageTypes === 'generic';
const canDelegate = (c) => isServer(c) && c.actorState === 'reply' && c.blocks !== 'sexpr';
/** `delegate work(n)`: another process works out the reply, and the server goes on. */
export const delegates = (c) => canDelegate(c) && c.delegation === 'delegate';
const canReplyLater = (c) => canDelegate(c) && checksMessages(c) && c.stdlibNames === 'modules';
/** `on Take() Item from caller`: the server keeps who waits, and `actors.reply` replies later. */
export const repliesLater = (c) => canReplyLater(c) && c.laterReplies === 'from';
const canShareNames = (c) => isActors(c) && c.actorAddress === 'registry' && c.blocks !== 'sexpr';
/** `spawn Room() as rooms("tea") unless taken`: whoever has the name already stays, and its address comes out. */
export const asksWhetherTaken = (c) => canShareNames(c) && c.takenNames === 'unless';
/** `registry rooms: Room across nodes`: the names of all programs in a cluster. */
export const namesNodes = (c) => canShareNames(c) && c.nodeNames === 'across';
const canStart = (c) => isServer(c) && c.handlers === 'shared' && c.blocks !== 'sexpr';
/** `on Start` runs by itself before the first message, and nobody can send it. */
export const runsStart = (c) => canStart(c) && c.startHandler === 'on';
const canSayMessages = (c) => isServer(c) && c.messageSyntax === 'operator' && c.blocks !== 'sexpr';
/** `call Total() on counter` and `cast Add(1) on counter`, in words. */
export const saysMessages = (c) => canSayMessages(c) && c.messageWords === 'on';
const canLeaveParens = (c) => isServer(c) && c.blocks !== 'sexpr';
/** `call Total on counter`: a message that carries nothing is only its name. */
export const bareMessages = (c) => canLeaveParens(c) && c.emptyMessage === 'bare';
const canCallMessages = (c) => isServer(c) && c.messageSyntax === 'operator' && c.stdlibNames === 'modules' && c.blocks !== 'sexpr';
/** Messages can also be sent with `actors.cast` and `actors.call`, which take the address first. */
export const callsMessages = (c) => canCallMessages(c) && c.messageCalls === 'module';
const canAskKind = (c) => isServer(c) && checksMessages(c) && c.stdlibNames === 'modules';
/** `actors.as` finds out which kind of actor an address leads to. */
export const asksKind = (c) => canAskKind(c) && c.addressKind === 'as';
const canHaveTasks = (c) => isServer(c) && c.stdlibNames === 'modules';
/** `tasks.async` runs a function in an actor of its own, and `tasks.await` waits for its value. */
export const givesTasks = (c) => canHaveTasks(c) && c.tasks === 'module';
/** `tables.get` looks something up that a server wrote, without asking it. */
export const sharesTables = (c) => canHaveTasks(c) && c.sharedTables === 'module';
/** Tasks that run side by side and pass values to each other. */
const hasTasks = (c) => isActors(c) || c.concurrency === 'csp_channels';
const isMonitored = (c) => isActors(c) && c.monitoring !== 'none';
/** Patterns with results appear in `match`, and where a bare process receives messages. */
const hasArms = (c) => c.matching === 'match' || (isActors(c) && c.actorForm === 'process');

/** `"GET " + path` takes a text apart as it puts one together. */
export const joinsInPatterns = (c) => c.joinPattern === 'join' && hasPatterns(c) && c.blocks !== 'sexpr';
/** `<<size: U16, data: Bytes(size)>>`: numbers and their places in Bytes. */
export const packsBytes = (c) => c.bytesPattern === 'typed' && c.bytesType === 'own' && hasPatterns(c) && c.blocks !== 'sexpr';

/** Something in this language takes values apart. */
/** What stands between a pattern and a name for the whole value, or null. */
export const wholeSign = (c) => (hasPatterns(c) ? { as: 'as', equals: '=' }[c.wholePattern] ?? null : null);
/** Whether a loop over tuples could name their parts. */
const takesLoopsApart = (c) => c.loops === 'for_in' && c.blocks !== 'sexpr';
export const loopsOverParts = (c) => takesLoopsApart(c) && c.loopParts === 'tuple';
const couldOpenActors = (c) => c.concurrency === 'actors' && c.stdlibNames === 'modules';
/** Whether an open file is an actor. The simulator has none of those, so it only reads and writes whole files. */
export const opensActors = (c) => couldOpenActors(c) && c.openFiles === 'actor';
/** `Void` instead of `Unit`. Inside, it is always called Unit. */
export const saysVoid = (c) => hasTypes(c) && c.blocks !== 'sexpr' && c.nothing === 'void';
/** `(name, (first, second)) => ...`: a function without a name takes tuples apart, and so does a loop, to any depth. */
export const takesTuples = (c) => c.blocks !== 'sexpr' && c.lambdaParts === 'tuple';
/** The name of a loop variable whose parts have names, which no program can write. Tuples in it add their place to that. */
export const LOOP_ITEM = '(item)';
export const hasPatterns = (c) => c.matching !== 'if_only' || c.fnClauses === 'clauses' || isActors(c);

/** Values are made and taken apart by the names of their fields. */
export const usesFieldNames = (c) => c.construct !== 'order';
/** A type with one shape is declared with fields of its own, so a type with several shapes can list it by its name. */
const listsShapes = (c) => (c.dataModel === 'adt' ? c.productForm !== 'variant' : c.variants === 'type');
/** Fields can get a new value after the value was made. */
const canChangeFields = (c) => c.mutability !== 'pure_immutable';

/** A field with `when` only exists in designs where it decides something. One with `under` refines an option of another field. */
export const STEPS = [
  {
    id: 'identity', short: 'Identity', title: 'Identity & Core Philosophy',
    desc: 'Name the language and decide what it is for. Everything after this should serve these choices.',
    fields: [
      { key: 'name', kind: 'text', label: 'Language name', placeholder: 'Aether', maxLength: 32 },
      { key: 'ext', kind: 'text', label: 'File extension', placeholder: 'ae', maxLength: 8, prefix: '.' },
      { key: 'color', kind: 'color', label: 'Color' },
      {
        key: 'paradigm', label: 'Primary paradigm', options: [
          opt('multi', 'Multi-Paradigm', 'Mix functional, procedural and object styles freely.'),
          opt('imperative', 'Imperative / Procedural', 'Explicit statements and state, close to the machine.'),
          opt('oop', 'Object-Oriented', 'Behaviour lives with data in classes and interfaces.'),
          opt('functional', 'Functional-First', 'Expressions, composition and immutable data.'),
        ],
      },
      {
        key: 'execution', label: 'Execution model', options: [
          opt('aot', 'Compiled Native (AOT)', 'Machine code ahead of time. Fastest runtime, slowest build.'),
          opt('vm', 'Bytecode VM', 'Portable bytecode on a virtual machine, JIT-ready.'),
          opt('interpreted', 'Tree-Walk Interpreter', 'Runs the AST directly. Simplest to build.'),
          opt('transpiled', 'Transpiled', 'Emits another language and borrows its ecosystem. TypeScript, Gleam.'),
        ],
      },
      {
        key: 'backend', label: 'What writes the machine code', under: ['execution', 'aot'], when: (c) => c.execution === 'aot', options: [
          opt('llvm', 'LLVM', 'Fastest programs, slowest builds. Rust, Swift'),
          opt('cranelift', 'Cranelift', 'Quicker builds, slower programs. Wasmtime'),
          opt('both', 'Cranelift + LLVM', 'Quick debug builds, fast releases'),
          opt('qbe', 'QBE', 'Small and simple, basic optimization. Hare'),
          opt('own', 'Your own', 'Full control, but every processor is extra work. Go'),
        ],
      },
      {
        key: 'target', label: 'Which language comes out', under: ['execution', 'transpiled'], when: (c) => c.execution === 'transpiled', options: [
          opt('js', 'JavaScript', 'Runs in every browser, on one thread. TypeScript, Elm'),
          opt('go', 'Go', 'Brings goroutines, a collector and a network library. Borgo'),
          opt('rust', 'Rust', 'Fast and without a collector, but its borrow checker reads the output too'),
          opt('c', 'C', 'Runs everywhere, and brings almost nothing along. Nim'),
          opt('erlang', 'Erlang', 'Brings processes, mailboxes and supervisors. Gleam'),
        ],
      },
      {
        key: 'domain', label: 'Target domain', options: [
          opt('general', 'General Purpose', 'Balanced defaults for most software.'),
          opt('systems', 'Systems & Embedded', 'Predictable latency and control over memory.'),
          opt('web', 'Web & Application', 'Services, UIs and network-heavy code.'),
          opt('data', 'Data & Scripting', 'Short programs, pipelines and exploration.'),
        ],
      },
    ],
  },
  {
    id: 'syntax', short: 'Syntax', title: 'Syntax & Lexical Grammar',
    desc: 'The surface people see first: how blocks, statements, comments and names look.',
    fields: [
      {
        key: 'blocks', label: 'Block structure', options: [
          opt('braces', 'Curly braces', 'Familiar, and layout does not matter.'),
          opt('indent', 'Indentation (off-side)', 'Layout defines structure, no closing token.'),
          opt('keywords', 'Keyword blocks', 'Reads like prose, as in Ruby and Lua.'),
          opt('sexpr', 'S-Expressions', 'Code is data, ideal for macros.'),
        ],
      },
      {
        key: 'semicolons', label: 'Statement terminator', options: [
          opt('optional', 'Newline / optional', 'A line break ends the statement.'),
          opt('required', 'Required ;', 'Every statement ends explicitly.'),
        ],
      },
      {
        key: 'comments', label: 'Line comments', options: [
          opt('slash', '//', 'C, Rust, Go, JavaScript.'),
          opt('hash', '#', 'Python, Ruby, shell.'),
          opt('dash', '--', 'Haskell, Lua, SQL.'),
          opt('semi', ';;', 'Lisp family.'),
        ],
      },
      {
        key: 'naming', label: 'Identifier convention', options: [
          opt('camel', 'camelCase', 'JavaScript, Java, Swift.'),
          opt('snake', 'snake_case', 'Python, Rust, C.'),
          opt('kebab', 'kebab-case', 'Lisp family. Minus needs spaces around it.'),
        ],
      },
    ],
  },
  {
    id: 'variables', short: 'Variables', title: 'Bindings, Mutability & Nullability',
    desc: 'How values get names, whether they may change, and how absence is expressed.',
    fields: [
      {
        key: 'varKeyword', label: 'Binding keyword', options: [
          opt('let', 'let', 'Rust, Swift, JavaScript.'),
          opt('var', 'var', 'Go, C#.'),
          opt('val', 'val', 'Scala, Kotlin. Bindings that change use var.'),
          opt('def', 'def', 'Clojure, Groovy.'),
          opt('none', 'Implicit', 'The first assignment declares, as in Python.'),
        ],
      },
      {
        key: 'mutability', label: 'Mutability', options: [
          opt('immutable_default', 'Immutable by default', 'Opt in to change with an extra keyword.'),
          opt('mutable_default', 'Mutable by default', 'Any binding can be reassigned.'),
          opt('pure_immutable', 'Purely immutable', 'No reassignment anywhere in the language.'),
        ],
      },
      {
        key: 'rebinding', label: 'Shadowing: a second value for a name', when: (c) => !(c.varKeyword === 'none' && c.mutability === 'mutable_default'), options: [
          opt('shadow', 'Anywhere', 'Also in an inner block, where it is gone at the end. The old value itself never changes. Rust, Elixir, Gleam.'),
          opt('block', 'In the same block', 'Step by step a name can get a new value, but a loop or an if cannot hide one from outside.'),
          opt('forbid', 'Not allowed', 'Inside a function, a name means one thing. Zig, Erlang.'),
        ],
      },
      {
        key: 'unusedName', label: 'A value nobody uses', options: [
          opt('warn', 'A warning', 'The program still runs. This is how Rust and Elixir notice a name that was hidden by mistake.'),
          opt('error', 'Does not compile', 'Strict, also while trying something out. Go, Zig.'),
          opt('allow', 'Nothing', 'Left to a separate tool. Python, JavaScript.'),
        ],
      },
      {
        key: 'unusedMark', label: 'When that is meant', under: ['unusedName', 'error'], options: [
          opt('underscore', 'A name that starts with _', 'Short, but the name has to change once it is used. Rust, Elixir, Gleam.'),
          opt('comment', 'A comment: --ignore', 'At the end of the line, with room for a reason. The name stays what it is. Like eslint-disable-line.'),
        ],
      },
      {
        key: 'assignOp', label: 'Assignment operator', options: [
          opt('=', '=', 'Universal, easy to confuse with ==.'),
          opt(':=', ':=', 'Go, Pascal. Visually distinct from equality.'),
          opt('<-', '<-', 'R, OCaml refs. Reads as “gets”.'),
        ],
      },
      {
        key: 'nullSafety', label: 'Absence of a value', options: [
          opt('option', 'Option<T>', 'Some / None, unwrapped explicitly.'),
          opt('nullable', 'T?', 'Nullable types with ?? and ?. operators.'),
          opt('classic_null', 'null / nil', 'Any reference may be null.'),
        ],
      },
    ],
  },
  {
    id: 'types', short: 'Types', title: 'Type System Design',
    desc: 'What the compiler knows before the program runs, and how much the author has to write.',
    fields: [
      {
        key: 'typing', label: 'Typing discipline', options: [
          opt('static', 'Static', 'Checked before the program runs.'),
          opt('dynamic', 'Dynamic', 'Checked while the program runs.'),
          opt('gradual', 'Gradual', 'Annotate the boundaries, leave the rest open.'),
        ],
      },
      {
        key: 'inference', label: 'Type inference', options: [
          opt('full', 'Full (global)', 'Hindley–Milner style. Private signatures are inferred.'),
          opt('local', 'Local', 'Signatures annotated, bodies inferred.'),
          opt('explicit', 'Explicit required', 'Every binding states its type.'),
        ],
      },
      {
        key: 'typeSyntax', label: 'Annotation syntax', options: [
          opt('colon_suffix', 'x: Int', 'Name first, type after a colon.'),
          opt('prefix', 'Int x', 'Type first, C-style.'),
          opt('none', 'No annotations', 'Types never appear in source.'),
        ],
      },
      {
        key: 'compatibility', label: 'Type compatibility', options: [
          opt('nominal', 'Nominal', 'Types match by declared name.'),
          opt('structural', 'Structural', 'Types match by shape.'),
        ],
      },
      {
        key: 'generics', label: 'Generics', options: [
          opt('angle', 'List<T>', 'Familiar, needs parser care around <.'),
          opt('square', 'List[T]', 'Unambiguous to parse.'),
          opt('none', 'No generics', 'Smaller compiler, less reuse.'),
        ],
      },
      {
        key: 'bounds', label: 'What generic code may do with a value', under: ['generics'], when: (c) => hasTypes(c) && c.generics !== 'none', options: [
          opt('named', 'What its signature asks for', 'T: Ord can be compared, T: Num can be added. Rust, Haskell, Swift.'),
          opt('none', 'Nothing by itself', 'The caller passes in the functions it needs. Gleam, OCaml.'),
          opt('late', 'Anything', 'Checked again for every type it is used with. C++, Zig.'),
        ],
      },
    ],
  },
  {
    id: 'values', short: 'Basic types', title: 'Basic Types: Numbers & Text', sample: 'values',
    desc: 'Which types come with the language, and what they do at their edges. Programs rely on these answers, so they are hard to change later.',
    fields: [
      {
        key: 'intSizes', group: 'Numbers', label: 'Types for whole numbers', options: [
          opt('one', 'Only Int', 'One type for everything. Python, Gleam, Elixir.'),
          opt('sized', 'Int and fixed sizes', 'Also I8 to I64 and U8 to U64, for files, networks and C. Rust, Go, Swift.'),
        ],
      },
      {
        key: 'intOverflow', group: 'Numbers', label: 'When a whole number gets too big', options: [
          opt('checked', 'The program stops', 'Int has 64 bits, and leaving that range is a crash. Swift.'),
          opt('wrap', 'It wraps around', 'Int has 64 bits, and the largest is followed by the smallest. Java, Go.'),
          opt('big', 'It grows', 'Int has no limit, at the cost of speed. Python, Erlang.'),
        ],
      },
      {
        key: 'division', group: 'Numbers', label: 'Dividing whole numbers', options: [
          opt('int', 'Gives a whole number', 'Int stays Int, and the rest is dropped. C, Rust, Go.'),
          opt('float', 'Gives a decimal number', 'div(7, 2) drops the rest. Python, JavaScript.'),
        ],
      },
      {
        key: 'intRounding', label: 'Below zero, the rest is dropped', under: ['division'], options: [
          opt('zero', 'Towards zero', 'As if the sign was not there, so -7 % 2 is -1. C, Rust, Go, Java.'),
          opt('down', 'Downwards', 'Always to the smaller number, so -7 % 2 is 1. Python, Ruby.'),
        ],
      },
      {
        key: 'numberMix', group: 'Numbers', label: 'Int and Float in one calculation', options: [
          opt('auto', 'Int becomes Float', 'Works without a word, but large numbers may lose digits. C, Java, Python.'),
          opt('explicit', 'Only when written out', 'A written 2 still fits anywhere, a variable has to be converted. Rust, Go, Swift.'),
        ],
      },
      {
        key: 'floatZero', group: 'Numbers', label: 'Dividing a Float by zero', options: [
          opt('crash', 'The program stops', 'The mistake shows where it happens. Python, Erlang.'),
          opt('infinity', 'Gives infinity', 'The rule of the hardware, IEEE 754. 0.0 / 0.0 is not a number. C, Rust, Go.'),
        ],
      },
      {
        key: 'decimals', group: 'Numbers', label: 'Exact decimal numbers', options: [
          opt('none', 'Not built in', 'Money is counted in cents, or comes from a package. C, Go, Rust.'),
          opt('builtin', 'A Decimal type', 'Slower than Float, and right to the last digit. C#, Swift, SQL.'),
        ],
      },
      {
        key: 'interpolation', group: 'Text', label: 'Values inside text', options: [
          opt('none', 'Joined piece by piece', 'No extra syntax, but values that are not text need str(...). Gleam, Go.'),
          opt('dollar', 'Dollar and braces', 'JavaScript, Kotlin, Dart.'),
          opt('hash', 'Hash and braces', 'Ruby, Elixir.'),
          opt('braces', 'Only braces', 'Shortest, but a plain brace needs a backslash. Python, C#.'),
        ],
      },
      {
        key: 'concat', group: 'Text', label: 'Joining two texts or lists', options: [
          opt('plus', 'a + b', 'The sign for adding does both. Java, Python, Rust.'),
          opt('angle', 'a <> b', '+ is only for numbers. Elixir, Gleam.'),
          opt('double', 'a ++ b', '+ is only for numbers. Haskell, Zig.'),
        ],
      },
      {
        key: 'textUnit', group: 'Text', label: 'What counts as one character', options: [
          opt('grapheme', 'What a reader sees', 'An emoji is one, however it is built. Swift, Elixir.'),
          opt('codepoint', 'A Unicode code point', 'Simple and quick, but some emoji count as several. Python.'),
          opt('byte', 'A byte', 'Fastest, and only right for English. C, Go, Rust.'),
        ],
      },
      {
        key: 'charType', label: 'The type of one character', under: ['textUnit'], when: (c) => c.textUnit !== 'byte', options: [
          opt('text', 'A short text', 'One type less to learn, and both quotes mean the same. Python, JavaScript, Gleam.'),
          opt('char', 'Char', "'a' is one character and \"a\" is a text. Rust, Java, Haskell."),
        ],
      },
      {
        key: 'textAccess', group: 'Text', label: 'Looking into a text', options: [
          opt('direct', 'Like a list', 'Positions and loops work on text as well. Python, Go, Swift.'),
          opt('functions', 'As a list of characters', 'chars(...) makes the list, so nobody expects it to be free. Rust, Gleam, Elixir.'),
        ],
      },
      {
        key: 'rawText', group: 'Text', label: 'Text without escapes', options: [
          opt('none', 'None', 'A backslash in a pattern or a path is written twice. Java, Lua.'),
          opt('prefix', 'r"..."', 'A backslash stands for itself there, and one without a meaning in any other text is a mistake. Python, Rust.'),
        ],
      },
      {
        key: 'bytesType', group: 'Text', label: 'Raw bytes', options: [
          opt('own', 'A Bytes type', 'Compact, with b"..." in source. Python, Elixir, C#.'),
          opt('list', 'A list of numbers', 'No new type. Every number is from 0 to 255. Go, Rust.'),
        ],
      },
      {
        key: 'htmlText', group: 'Text', label: 'Pages for a browser', when: hasServices, options: [
          opt('none', 'Written as text', 'Whoever puts a page together escapes every value by hand, and one that is forgotten lets others run scripts in it. PHP, ERB.'),
          opt('prefix', 'html"..."', 'A type of its own, in which every value is only text, whatever somebody typed. A value where that is not enough, like in a script, does not compile. JSX, HEEx, html/template in Go.'),
        ],
      },
    ],
  },
  {
    id: 'functions', short: 'Functions', title: 'Functions',
    desc: 'How functions are declared, what they give back and how calls are combined.',
    fields: [
      {
        key: 'fnKeyword', label: 'Function keyword', options: [
          opt('fn', 'fn', 'Rust, Zig.'),
          opt('func', 'func', 'Go, Swift.'),
          opt('def', 'def', 'Python, Ruby, Scala.'),
          opt('function', 'function', 'JavaScript, Lua.'),
          opt('defn', 'defn', 'Clojure.'),
        ],
      },
      {
        key: 'fnClauses', label: 'Different cases', options: [
          opt('clauses', 'One version per case', 'Versions have patterns for parameters and are tried from top to bottom. Elixir, Haskell.'),
          opt('one', 'One body', 'The function looks at its arguments itself. Rust, Go, Python.'),
        ],
      },
      {
        key: 'shortFn', label: 'Functions on one line', options: [
          opt('block', 'Like a block', 'The usual block, opened and closed on one line. Elixir, Python.'),
          opt('equals', 'Like a binding', 'A name for a value, with the same sign as a variable. Kotlin, Scala, Haskell.'),
          opt('arrow', 'After an arrow', 'The value stands behind `=>`. C#, Dart.'),
          opt('none', 'No short form', 'Every function has a block over several lines. Go, Rust.'),
        ],
      },
      {
        key: 'lambda', label: 'Functions without a name', options: [
          opt('fat', 'x => …', 'A fat arrow. JavaScript, C#, Scala.'),
          opt('thin', 'x -> …', 'A thin arrow. Java, Haskell, Julia.'),
          opt('bars', '|x| …', 'Parameters between bars. Rust, Ruby.'),
          opt('named', 'Like any function', 'The usual function, only without its name. Go, Erlang, Gleam.'),
        ],
      },
      {
        key: 'lambdaParts', label: 'A tuple for a function without a name', when: (c) => c.blocks !== 'sexpr', options: [
          opt('none', 'Has one name', 'The first line takes it apart, or a match does.'),
          opt('tuple', 'Every part has a name', 'Several names take one tuple apart, and next to other values it has parentheses of its own, to any depth. Loops that name the parts of a tuple go as deep. Kotlin, close to Rust and Elixir.'),
        ],
      },
      {
        key: 'returnStyle', label: 'Return style', options: [
          opt('implicit', 'Last expression', 'The final expression is the result.'),
          opt('explicit', 'return keyword', 'Results are always spelled out.'),
        ],
      },
      {
        key: 'returnArrow', label: 'Return type notation', options: [
          opt('arrow', '-> Type', 'Rust, Swift, Python.'),
          opt('colon', ': Type', 'TypeScript, Kotlin, Scala.'),
          opt('space', 'Type', 'Go.'),
          opt('none', 'Omitted', 'Return types are never written.'),
        ],
      },
      {
        key: 'callStyle', label: 'Passing arguments', options: [
          opt('positional', 'By position', 'One way to call a function. C, Go, Erlang.'),
          opt('named', 'By position or by name', 'Parameters can also have default values. Python, Kotlin, C#.'),
        ],
      },
      {
        key: 'pipeOp', label: 'Pipeline operator', options: [
          opt('enabled', '|> enabled', 'Elixir, F#, Gleam. Steps read in order.'),
          opt('disabled', 'Method chaining', 'Java, Rust, Kotlin. Steps are methods.'),
        ],
      },
    ],
  },
  {
    id: 'control', short: 'Control flow', title: 'Control Flow', sample: 'flow',
    desc: 'How a program decides what to do next.',
    fields: [
      {
        key: 'matching', label: 'Branching', options: [
          opt('match', 'match', 'Exhaustive pattern matching, usable as an expression.'),
          opt('switch', 'switch / case', 'Statement-style branching, no fallthrough.'),
          opt('if_only', 'if / else only', 'One way to branch, smallest grammar.'),
        ],
      },
      {
        key: 'matchArrow', label: 'Between pattern and result', under: ['matching', 'match'], when: hasArms, options: [
          opt('fat', '=>', 'Rust, C#'),
          opt('thin', '->', 'OCaml, Kotlin'),
          opt('colon', ':', 'Dart'),
        ],
      },
      {
        key: 'armGuard', label: 'Condition on a pattern', when: hasPatterns, options: [
          opt('when', 'n when n > 0', 'A word of its own. Elixir, C#, OCaml.'),
          opt('if', 'n if n > 0', 'No new keyword. Rust, Python, Scala.'),
          opt('none', 'Not possible', 'A pattern is all there is, and the branch tests the rest.'),
        ],
      },
      {
        key: 'listPattern', label: 'First item and the rest', when: hasPatterns, options: [
          opt('bar', '[first | rest]', 'Elixir, Erlang, Prolog.'),
          opt('spread', '[first, ..rest]', 'Gleam. JavaScript and Rust look similar.'),
        ],
      },
      {
        key: 'wholePattern', label: 'A name for the whole value', when: hasPatterns, options: [
          opt('none', 'Not possible', 'Name the value first, and take it apart inside.'),
          opt('as', 'Circle(r) as shape', 'Reads like a sentence. Python, Gleam, OCaml, F#.'),
          opt('equals', 'Circle(r) = shape', 'No new word, but `=` then has two meanings. Elixir, Erlang.'),
        ],
      },
      {
        key: 'joinPattern', label: 'The start of a text', when: (c) => hasPatterns(c) && c.blocks !== 'sexpr', options: [
          opt('none', 'With functions', 'A condition asks for the start, and slicing takes the rest.'),
          opt('join', '"GET " + path', 'Joining, read backwards. One part is open, with known text before it, after it or both. Elixir and Gleam know the start only.'),
        ],
      },
      {
        key: 'bytesPattern', label: 'Numbers in bytes', when: (c) => hasPatterns(c) && c.blocks !== 'sexpr' && c.bytesType === 'own', options: [
          opt('none', 'With functions', 'Every byte is taken by its position. Go, Python.'),
          opt('typed', '<<size: U16, data: Bytes(size)>>', 'Each part has a name and says how it is stored. The same form makes the bytes. After Erlang, Elixir and Gleam.'),
        ],
      },
      {
        key: 'elseIf', label: 'Further conditions', options: [
          opt('else_if', 'else if', 'Two words, no new keyword. C, Rust, Go.'),
          opt('elif', 'elif', 'One short keyword. Python, shell.'),
          opt('elsif', 'elsif', 'Reads almost like English. Ruby, Perl, Ada.'),
        ],
      },
      {
        key: 'conditional', label: 'Choosing a value', options: [
          opt('if_expr', 'if is an expression', 'One construct for both uses. Rust, Kotlin.'),
          opt('ternary', 'c ? a : b', 'Compact, hard to read when nested. C, JavaScript.'),
          opt('postfix', 'a if c else b', 'The usual value comes first. Python.'),
        ],
      },
      {
        key: 'guards', label: 'Leaving early', options: [
          opt('none', 'A plain if', 'Test for the bad case and return.'),
          opt('guard', 'guard', 'States what must hold, and has to leave otherwise. Swift.'),
          opt('unless', 'unless', 'An if that runs when the condition is false. Ruby.'),
        ],
      },
    ],
  },
  {
    id: 'iteration', short: 'Iteration', title: 'Iteration Style', sample: 'flow',
    desc: 'How a program repeats work, and how it walks through a collection.',
    fields: [
      {
        key: 'loops', label: 'Main way to loop', options: [
          opt('for_in', 'for x in iter', 'Iterate any collection.'),
          opt('c_for', 'for (i = 0; ...)', 'Explicit counter, C-style.'),
          opt('functional', 'Higher-order functions', 'map, filter, reduce and recursion.'),
        ],
      },
      {
        key: 'rangeSyntax', label: 'Ranges', options: [
          opt('inclusive', '1..3', 'Both ends count. Ruby, Kotlin.'),
          opt('exclusive', '1..<4', 'The end does not count, and it shows. Swift.'),
          opt('call', 'range(1, 4)', 'An ordinary function, no new syntax. Python.'),
        ],
      },
      {
        key: 'indexed', label: 'Looping with an index', under: ['loops', 'for_in'], when: (c) => c.loops === 'for_in', options: [
          opt('pair', 'for i, x in items', 'The loop counts by itself. Go, Odin.'),
          opt('enumerate', 'enumerate(items)', 'A function pairs each item with its index. Python, Rust.'),
        ],
      },
      {
        key: 'loopParts', label: 'Looping over tuples', under: ['loops', 'for_in'], when: takesLoopsApart, options: [
          opt('name', 'for pair in pairs', 'The whole has a name, and the first line takes it apart.'),
          opt('tuple', 'for (a, b) in pairs', 'Every part has a name at once. Rust, Python, Swift.'),
        ],
      },
      {
        key: 'comprehension', label: 'Building lists', options: [
          opt('none', 'map and filter', 'No extra syntax.'),
          opt('for', '[x for x in items]', 'Reads like a loop inside a list. Python.'),
          opt('bar', '[x | x <- items]', 'Set notation from mathematics. Haskell, Erlang.'),
        ],
      },
      {
        key: 'forever', label: 'Endless loops', when: (c) => c.loops !== 'functional', options: [
          opt('while_true', 'while true', 'Nothing new to learn.'),
          opt('loop', 'loop', 'Says it on purpose, and the compiler knows. Rust.'),
        ],
      },
      {
        key: 'loopExit', label: 'Leaving nested loops', when: (c) => c.loops !== 'functional', options: [
          opt('plain', 'break the inner loop', 'For more, move the loops into a function. C, Python.'),
          opt('labeled', 'Labeled loops', 'A break can name the loop it ends. Java, Rust, Go.'),
        ],
      },
    ],
  },
  {
    id: 'data', short: 'Data types', title: 'Data Types: Structs, Classes & Variants', sample: 'data',
    desc: 'How a program describes its own data, how such values are made and compared, and who can look inside.',
    fields: [
      {
        key: 'dataModel', group: 'Declaring a type', label: 'Types with several fields', options: [
          opt('struct_trait', 'Structs + Traits', 'Plain data, and traits for what types have in common. Rust, Go, Swift.'),
          opt('class_oop', 'Classes + Interfaces', 'Data and behaviour in one place. Java, C#, Python.'),
          opt('adt', 'Types + Functions', 'Only data. Behaviour is in ordinary functions. Haskell, OCaml, Gleam.'),
        ],
      },
      {
        key: 'methodPlace', label: 'Where its functions stand', under: ['dataModel', 'struct_trait'], when: (c) => c.dataModel === 'struct_trait', options: [
          opt('apart', 'In an impl block', 'Can be added later, also in another file. Rust, Swift.'),
          opt('inside', 'In the struct', 'Everything about a type is in one place. Zig, C#.'),
        ],
      },
      {
        key: 'inheritance', label: 'Which classes can be extended', under: ['dataModel', 'class_oop'], when: (c) => c.dataModel === 'class_oop', options: [
          opt('open', 'All of them', 'Java, Python, Ruby.'),
          opt('marked', 'Those marked open', 'Kotlin, Swift.'),
          opt('none', 'None', 'Only interfaces are shared.'),
        ],
      },
      {
        key: 'newWord', label: 'Making an object', under: ['dataModel', 'class_oop'], when: (c) => c.dataModel === 'class_oop', options: [
          opt('word', 'new Point(1, 2)', 'Java, C#, JavaScript.'),
          opt('method', 'Point.new(1, 2)', 'Ruby, Crystal.'),
          opt('none', 'Point(1, 2)', 'Kotlin, Python, Swift.'),
        ],
      },
      {
        key: 'productForm', label: 'A type with one shape', under: ['dataModel', 'adt'], when: (c) => c.dataModel === 'adt', options: [
          opt('variant', 'One variant', 'The only variant repeats the name. Haskell, OCaml.'),
          opt('short', 'Fields after the name', 'Nothing is repeated. Scala, Kotlin records.'),
          opt('struct', 'A struct', 'Tells one shape and several apart at first sight. Rust, Zig.'),
        ],
      },
      {
        key: 'traits', label: 'One function for many types', under: ['dataModel', 'adt'], when: canShare, options: [
          opt('none', 'Written for each type', 'Every function takes one type, or takes a function as a parameter. Gleam, OCaml.'),
          opt('impl', 'trait and impl', 'A trait lists functions, and an impl has them for one type. Values still have no methods. Haskell classes, Elixir protocols.'),
        ],
      },
      {
        key: 'variants', group: 'Declaring a type', label: 'Types with several shapes', when: (c) => c.dataModel !== 'adt', options: [
          opt('type', 'type', 'The shapes in a row, with bars between them. F#, TypeScript.'),
          opt('enum', 'enum', 'A block with one shape per line. Rust, Swift, Scala.'),
          opt('none', 'No variants', 'A shared trait or class takes their place. Go, C, older Java.'),
        ],
      },
      {
        key: 'shapeForm', group: 'Declaring a type', label: 'What such a shape can be', when: listsShapes, options: [
          opt('own', 'Only fields of its own', 'A type that exists goes inside, as one of the fields. Rust, Haskell, Gleam.'),
          opt('types', 'Also a type that exists', 'It is a shape itself, and can be one in several types. Like a union in TypeScript or Scala.'),
        ],
      },
      {
        key: 'nothing', group: 'Declaring a type', label: 'The type of nothing at all', when: (c) => hasTypes(c) && c.blocks !== 'sexpr', options: [
          opt('unit', 'Unit', 'A type with one value, which a function gives that gives nothing. Kotlin, Scala, F#.'),
          opt('void', 'Void, and Ok() without a value', 'A name that many know, and what only worked has nothing to carry. Swift.'),
        ],
      },
      {
        key: 'typeAlias', group: 'Declaring a type', label: 'A new name for a type', when: (c) => hasTypes(c), options: [
          opt('alias', 'Another name', 'Shorter to write, and still the same type. Python, Gleam.'),
          opt('distinct', 'A type of its own', 'An order number is no user number, even if both are Int. Ada, Haskell newtype.'),
          opt('both', 'Both', 'Two words, so everyone sees which is meant. Rust, Go, Kotlin.'),
          opt('none', 'Neither', 'Every type has one name.'),
        ],
      },
      {
        key: 'construct', group: 'Making and reading values', label: 'Making a value, and taking it apart', options: [
          opt('order', 'In order', 'Short, but the reader has to know the order. Haskell, Java, Python.'),
          opt('names', 'By name', 'Like a call with named arguments. Kotlin, Swift, Gleam.'),
          opt('braces', 'By name, in braces', 'Looks different from a call. Rust, Go, Elixir.'),
        ],
      },
      {
        key: 'fieldNames', label: 'Leaving the names out', under: ['construct'], when: usesFieldNames, options: [
          opt('always', 'Never', 'Whoever reads it always sees what is what.'),
          opt('shapes', 'Also in shapes of a type', 'Rect(3, 4) reads like a message. A struct still needs its names. Swift.'),
        ],
      },
      {
        key: 'fieldShorthand', label: 'A variable with the name of the field', under: ['construct'], when: usesFieldNames, options: [
          opt('on', 'Is written once', 'Rust, JavaScript.'),
          opt('off', 'Is written twice', 'Go, Python.'),
        ],
      },
      {
        key: 'fieldRest', label: 'Fields a pattern leaves out', under: ['construct'], when: (c) => usesFieldNames(c) && hasPatterns(c), options: [
          opt('marked', 'Shown with ..', 'Rust, Gleam.'),
          opt('free', 'Simply left out', 'Elixir, JavaScript.'),
        ],
      },
      {
        key: 'fieldDefaults', group: 'Making and reading values', label: 'Fields with a default value', options: [
          opt('on', 'In the declaration', 'A value can leave them out. Kotlin, Swift, Python, Elixir.'),
          opt('off', 'None', 'Every value names every field, so a new field shows up everywhere. Rust, Haskell, Gleam.'),
        ],
      },
      {
        key: 'update', group: 'Making and reading values', label: 'Changing one field', when: (c) => c.mutability !== 'mutable_default', options: [
          opt('spread', 'Spread', 'A new value that starts from an old one. Rust, Gleam.'),
          opt('with', 'With', 'The old value comes first. C#, F#, OCaml.'),
          opt('copy', 'Copy method', 'Every type has one. Kotlin, Scala.'),
          opt('none', 'No shortcut', 'Every field is written out again.'),
        ],
      },
      {
        key: 'fieldChange', group: 'Making and reading values', label: 'Which fields can get a new value', when: (c) => c.mutability === 'immutable_default', options: [
          opt('variable', 'All, if the variable can change', 'One word on the variable decides about everything in it. Rust, Swift.'),
          opt('field', 'Those that are marked', 'The type decides, wherever the value is. Kotlin, OCaml.'),
        ],
      },
      {
        key: 'copying', group: 'Making and reading values', label: 'Giving a value to another variable', when: (c) => canChangeFields(c) && c.memory !== 'ownership', options: [
          opt('share', 'Both mean the same value', 'A change through one shows in the other. Java, Python, classes in Swift.'),
          opt('copy', 'The other gets a copy', 'Nobody else can change what you hold. C, Go, structs in Swift.'),
        ],
      },
      {
        key: 'equality', group: 'Comparing', label: 'When two values are equal', when: (c) => c.dataModel !== 'adt', options: [
          opt('content', 'When all fields are', 'Two points at the same place are equal. Rust, Go, Elixir.'),
          opt('identity', 'When they are the same one', 'Two objects are two things, whatever is in them. Java, JavaScript.'),
        ],
      },
      {
        key: 'ordering', group: 'Comparing', label: 'Which of two values is smaller', options: [
          opt('none', 'Nobody knows', 'Sorting needs a function that says what counts. Go, Kotlin, Gleam.'),
          opt('fields', 'The first field that differs decides', 'Variants count in the order they are declared. Haskell, Elixir, Rust with derive.'),
          opt('tuples', 'Only tuples, part by part', 'Good for sorting by several things: by (-count, name). A struct says nothing about its order. Swift.'),
        ],
      },
      {
        key: 'visibility', group: 'What others see', label: 'Visibility', options: [
          opt('pub_keyword', 'pub', 'Private unless marked pub.'),
          opt('access_modifiers', 'public / private', 'Both sides are spelled out.'),
          opt('capitalized', 'Capitalized', 'Uppercase names are exported, Go-style.'),
          opt('underscore', '_private', 'A leading underscore marks internals.'),
        ],
      },
      {
        key: 'fieldPrivacy', group: 'What others see', label: 'Fields seen from another module', options: [
          opt('all', 'All of them', 'Whoever knows the type knows its fields. Elixir, C, TypeScript.'),
          opt('each', 'Every field decides', 'Marked like functions are. Rust, Go, Java.'),
          opt('type', 'All or none', 'An opaque type keeps everything to its module. Gleam, Haskell, Elm.'),
        ],
      },
    ],
  },
  {
    id: 'collections', short: 'Collections', title: 'Lists, Maps & Sets', sample: 'values',
    desc: 'How values are kept together, and what happens when one is not there.',
    fields: [
      {
        key: 'maps', label: 'Writing a map', options: [
          opt('brackets', 'Square brackets', 'Like a list, with keys. Swift.'),
          opt('braces', 'Braces', 'Familiar from JSON. Python, JavaScript.'),
          opt('call', 'A function', 'No new syntax. Gleam.'),
        ],
      },
      {
        key: 'sets', label: 'Sets, where every value is there once', options: [
          opt('builtin', 'A Set type', 'set([1, 2]) says what is meant and finds values quickly. Python, Swift, Rust.'),
          opt('none', 'Not built in', 'A map does the same with an unused value. Go, C.'),
        ],
      },
      {
        key: 'indexing', label: 'An index or key that does not exist', options: [
          opt('crash', 'The program stops', 'items[9] is a mistake. get(items, 9) asks first. Rust, Go, Python.'),
          opt('optional', 'It gives no value', 'items[9] is always checked, also where you know it exists. Gleam, Elixir.'),
        ],
      },
    ],
  },
  {
    id: 'modules', short: 'Modules', title: 'Modules & File Resolution', sample: 'project',
    desc: 'How a program is split over files, and how an import finds the file it means.',
    fields: [
      {
        key: 'moduleUnit', label: 'What is a module', options: [
          opt('file', 'Each file', 'The file name is the module name. Python, JavaScript.'),
          opt('directory', 'Each folder', 'Files in a folder share one namespace. Go.'),
          opt('declared', 'Declared in the file', 'The first line names the module. Haskell, Java.'),
        ],
      },
      {
        key: 'importStyle', label: 'What an import brings in', options: [
          opt('qualified', 'The module', 'Every use says where it comes from. Go, Elixir.'),
          opt('named', 'Chosen names', 'The import lists what is used. JavaScript, Rust.'),
          opt('open', 'Everything', 'Shortest to use, hardest to trace. F#, Ruby.'),
        ],
      },
      {
        key: 'resolution', label: 'How imports find files', options: [
          opt('relative', 'Relative path', 'Starts from the importing file. JavaScript, Zig.'),
          opt('root', 'From the project root', 'The same path everywhere. Go, Rust.'),
          opt('search', 'Search path', 'Looks in src, then lib, then packages. Python, C.'),
        ],
      },
      {
        key: 'cycles', label: 'Import cycles', options: [
          opt('forbid', 'Not allowed', 'Two modules cannot import each other. Go, Elm.'),
          opt('allow', 'Allowed', 'Convenient, but load order starts to matter.'),
        ],
      },
      {
        key: 'entryPoint', label: 'Where a program starts', options: [
          opt('main', 'In main', 'Outside functions there are only declarations and constants. C, Go, Rust.'),
          opt('top', 'At the top of the file', 'Statements run in order, good for scripts. Python, Ruby.'),
        ],
      },
    ],
  },
  {
    id: 'runtime', short: 'Runtime', title: 'Memory & Errors',
    desc: 'The expensive decisions. These shape the compiler, the runtime and every library.',
    fields: [
      {
        key: 'memory', label: 'Memory management', options: [
          opt('gc', 'Tracing GC', 'Automatic, with occasional pauses.'),
          opt('ownership', 'Ownership & borrowing', 'Checked at compile time, no runtime cost.'),
          opt('arc', 'Automatic ref counting', 'Deterministic, cycles need weak references.'),
          opt('manual', 'Manual alloc / free', 'Full control, full responsibility.'),
        ],
      },
      {
        key: 'cleanup', label: 'Closing files and connections', options: [
          opt('defer', 'Defer', 'Says right after opening what runs when the function ends. Go, Zig, Swift.'),
          opt('block', 'Using block', 'Closed at the end of its block. C#, Python with, Java try.'),
          opt('scope', 'By itself', 'Closed when the function that opened it ends. C++, Rust.'),
          opt('manual', 'By hand', 'Nothing helps, and nothing is hidden. C.'),
        ],
      },
      {
        key: 'openFiles', label: 'An open file', when: couldOpenActors, options: [
          opt('value', 'A value', 'Functions read and write it, and it belongs to whoever opened it. Go, Python, Rust.'),
          opt('actor', 'An actor', 'It gets messages like any other, so many can use one file, and a failure is a reply. Close to Erlang.'),
        ],
      },
      {
        key: 'errors', label: 'Error handling', options: [
          opt('result', 'Result<T, E> + ?', 'Errors are values, propagated with ?.'),
          opt('exceptions', 'try / catch', 'Errors unwind the stack.'),
          opt('multi_return', 'value, err', 'Errors are returned next to the value.'),
        ],
      },
      {
        key: 'unusedResult', label: 'A Result nobody looks at', under: ['errors', 'result'], when: (c) => c.errors === 'result' && c.typing !== 'dynamic', options: [
          opt('error', 'Does not compile', 'Give it to _ to ignore it on purpose. Zig, close to Rust.'),
          opt('allow', 'Ignored', 'Less to write, and failures can go unnoticed.'),
        ],
      },
    ],
  },
  {
    id: 'concurrency', short: 'Concurrency', title: 'Concurrency', sample: 'async',
    desc: 'How a program does several things at once, and how those parts talk to each other.',
    fields: [
      {
        key: 'concurrency', label: 'Concurrency model', options: [
          opt('async_await', 'async / await', 'Futures on an event loop.'),
          opt('csp_channels', 'Tasks & channels', 'spawn tasks that talk through channels.'),
          opt('actors', 'Actors', 'Isolated state, talking only through messages.'),
        ],
      },
      {
        key: 'awaitStyle', label: 'Waiting for a result', under: ['concurrency', 'async_await'], when: (c) => c.concurrency === 'async_await', options: [
          opt('prefix', 'await load()', 'JavaScript'),
          opt('postfix', 'load().await', 'Rust'),
        ],
      },
      {
        key: 'channelOps', label: 'Using a channel', under: ['concurrency', 'csp_channels'], when: (c) => c.concurrency === 'csp_channels', options: [
          opt('arrow', '<-', 'Go'),
          opt('method', 'send, recv', 'Rust, Kotlin'),
        ],
      },
      {
        key: 'actorForm', group: 'Actors', label: 'What an actor is', when: isActors, options: [
          opt('server', 'A server', 'State plus handlers; the loop is built in. This is GenServer as syntax.'),
          opt('process', 'A bare process', 'A body that receives messages in a loop. Erlang spawn.'),
        ],
      },
      {
        key: 'handlers', label: 'Kinds of messages', under: ['actorForm', 'server'], when: isServer, options: [
          opt('split', 'call and cast', 'The server says which messages get a reply. GenServer.'),
          opt('shared', 'One kind: on', 'A server only says what it does on a message. Whoever sends it decides whether to wait. Akka.'),
        ],
      },
      {
        key: 'actorState', label: 'Changing the state', under: ['actorForm', 'server'], when: isServer, options: [
          opt('reply', 'At the end, with the reply', 'reply left with (count: left). One place says how a message ends, and all of the change happens at once. Akka, gen_server in Erlang.'),
          opt('next', 'Set the next state', 'The current state never changes while a message is handled. GenServer.'),
          opt('assign', 'Assign to it', 'State behaves like variables. Akka, Pony, Swift.'),
        ],
      },
      {
        key: 'replyStyle', label: 'Answering a call', under: ['actorForm', 'server'], when: (c) => isServer(c) && c.actorState !== 'reply', options: [
          opt('value', 'The result is the reply', 'A handler answers like a function returns.'),
          opt('explicit', 'reply', 'Answer early and keep working afterwards. GenServer.reply.'),
        ],
      },
      {
        key: 'delegation', label: 'Replies that take long', under: ['actorForm', 'server'], when: canDelegate, options: [
          opt('none', 'The server works them out', 'Everybody else waits until it is done. Or it starts a task and sends the result on by hand.'),
          opt('delegate', 'delegate work(n)', 'A process of its own works out the reply and gives it to whoever waits, while the server goes on with the next message. If it crashes, the server does not. GenServer.reply from a Task, in one word.'),
        ],
      },
      {
        key: 'laterReplies', label: 'Replies that wait for something', under: ['actorForm', 'server'], when: canReplyLater, options: [
          opt('none', 'A handler always replies', 'Whoever cannot get an answer yet has to ask again, or leaves its address and waits for a message.'),
          opt('from', 'on Take Item from caller', 'The handler names whoever waits, the server keeps that in its state, and `actors.reply(caller, item)` replies when the time has come. It says whether somebody still waited. The `from` of handle_call and GenServer.reply, with types.'),
        ],
      },
      {
        key: 'startHandler', label: 'What a server does first', under: ['actorForm', 'server'], when: canStart, options: [
          opt('none', 'It waits for a message', 'The state gets its first values, and nothing else happens. Whoever starts the server also has to send it what gets it going.'),
          opt('on', 'on Start', 'A handler that runs once before the first message, and again after every restart. It can plan messages to itself, load what takes a while and set the state. Nobody can send `Start`. The `handle_continue` of GenServer.'),
        ],
      },
      {
        key: 'actorAddress', group: 'Actors', label: 'How an actor is addressed', when: isActors, options: [
          opt('pid', 'Process id', 'A new id after every restart, so old ids go stale. Erlang.'),
          opt('ref', 'Reference', 'Leads to the actor, and survives restarts. Akka, Gleam.'),
          opt('name', 'Registered name', 'Found by name from anywhere, survives restarts. Elixir.'),
          opt('registry', 'Name in a registry', 'Registries are global, and each holds its own names. Names are plain strings, so programs can build them. Elixir Registry.'),
        ],
      },
      {
        key: 'addressForm', label: 'Writing the address', under: ['actorAddress', 'registry'], when: (c) => isActors(c) && c.actorAddress === 'registry', options: [
          opt('call', 'users("user:1")', 'The registry turns a name into an address, so it always shows which actor is meant.'),
          opt('at', '"user:1@users"', 'One text for everything, like an email address.'),
          opt('path', '"users/user:1"', 'One text for everything, like a path.'),
        ],
      },
      {
        key: 'takenNames', label: 'Starting an actor whose name is in use', under: ['actorAddress', 'registry'], when: canShareNames, options: [
          opt('crash', 'Always a crash', 'A server in front of the registry decides who may start one, so that two do not try at once.'),
          opt('unless', 'unless taken', '`spawn Room(name) as rooms(name) unless taken` starts an actor if the name is free, and gives the address of whoever has it either way. The `whereis_or_start` that many write by hand in Erlang.'),
        ],
      },
      {
        key: 'nodeNames', label: 'Names on several machines', under: ['actorAddress', 'registry'], when: canShareNames, options: [
          opt('own', 'Every machine has its own', 'A registry belongs to one running program. To reach others, programs talk over HTTP or a database.'),
          opt('across', 'across nodes', '`registry rooms: Room across nodes` has the same names on all machines that joined a cluster, and messages go wherever the actor is. The `global` of Erlang, and Horde in Elixir. Here a program that joins runs as three nodes.'),
        ],
      },
      {
        key: 'protocol', group: 'Messages', label: 'What can be sent to an actor', when: (c) => isActors(c) && c.typing !== 'dynamic', options: [
          opt('checked', 'Only what it accepts', 'Every message, address and registry has a type, and receiving has to cover everything that can arrive. Gleam, Akka Typed.'),
          opt('open', 'Anything', 'A wrong message is only found when it arrives. Erlang, Elixir.'),
        ],
      },
      {
        key: 'protocols', label: 'An address of more than one kind of server', under: ['protocol', 'checked'], when: canPromise, options: [
          opt('none', 'No', 'An address always leads to one kind of server.'),
          opt('shape', 'protocol', 'A protocol names some messages. Every server that accepts them fits, without saying so. TypeScript interfaces, for messages.'),
        ],
      },
      {
        key: 'messageTypes', label: 'Types a message leaves open', under: ['protocol', 'checked'], when: canTakeAny, options: [
          opt('fixed', 'None', 'Every message carries the types it is declared with.'),
          opt('generic', 'on Query[A](text: String) List[A]', 'Whoever sends it settles them, like with a generic function. The same server answers with users here and with orders there.'),
        ],
      },
      {
        key: 'addressKind', group: 'Messages', label: 'An address of an unknown kind', when: canAskKind, options: [
          opt('none', 'Can only be compared', 'Look it up among addresses whose kind is known.'),
          opt('as', 'actors.as(who, Guest)', 'Gives the address with its kind, if it is one of those. Also for an actor that is gone.'),
        ],
      },
      {
        key: 'messageSyntax', group: 'Messages', label: 'Sending a message', when: isActors, options: [
          opt('operator', 'Operators', '! sends and moves on, !? waits for the reply. Erlang, Scala.'),
          opt('method', 'Methods', 'Looks like any other call. Akka Typed, Swift.'),
          opt('function', 'Functions', 'cast and call take the address first. Elixir.'),
        ],
      },
      {
        key: 'messageWords', group: 'Messages', label: 'Sending with words too', when: canSayMessages, options: [
          opt('none', 'Only operators', 'Short, but ! and !? have to be learned.'),
          opt('on', 'call Total() on counter', 'Reads like a sentence. The operators stay as short forms.'),
        ],
      },
      {
        key: 'emptyMessage', group: 'Messages', label: 'A message with nothing in it', when: canLeaveParens, options: [
          opt('parens', 'Total()', 'Looks like every other message.'),
          opt('bare', 'Total', 'Only its name, where it is declared and where it is sent. The parentheses may still be there.'),
        ],
      },
      {
        key: 'messageCalls', group: 'Messages', label: 'Sending with a function too', when: canCallMessages, options: [
          opt('none', 'Only operators', 'One way to send, which stands out from every call.'),
          opt('module', 'actors.cast, actors.call', 'Take the address first, so they stand in a chain of |>. The operators stay as short forms. GenServer.'),
        ],
      },
      {
        key: 'askTimeout', group: 'Messages', label: 'How long a call waits', when: isServer, options: [
          opt('limit', 'Five seconds', 'A single call can set its own limit. GenServer.'),
          opt('none', 'As long as it takes', 'A server that never answers keeps its callers waiting forever.'),
        ],
      },
      {
        key: 'askResult', group: 'Messages', label: 'When a call gets no answer', when: (c) => isServer(c) && c.errors !== 'exceptions', options: [
          opt('crash', 'The caller crashes too', 'Its own supervisor deals with it. GenServer.'),
          opt('value', 'The caller gets an error', 'Every call returns an error that has to be handled. Akka, Gleam.'),
        ],
      },
      {
        key: 'unknownMessage', group: 'Messages', label: 'A message nobody handles', when: (c) => isActors(c) && !checksMessages(c), options: [
          opt('crash', 'The receiver crashes', 'A mistake is a mistake, but any sender can cause it. GenServer.'),
          opt('skip', 'The receiver skips it', 'It is logged, and the actor keeps its state.'),
        ],
      },
      {
        key: 'lostMessage', group: 'Messages', label: 'A message to an actor that is gone', when: isActors, options: [
          opt('drop', 'Disappears', 'The sender never knows, as on a network. Erlang, Akka.'),
          opt('crash', 'Is an error for the sender', 'Mistakes surface early, but every send can fail.'),
        ],
      },
      {
        key: 'mailbox', group: 'Messages', label: 'Mailbox', when: isActors, options: [
          opt('unbounded', 'Unbounded', 'Sending never waits; a slow actor fills memory. Erlang.'),
          opt('bounded', 'Bounded', 'Holds 16 messages, then senders wait.'),
        ],
      },
      {
        key: 'onCrash', group: 'Crashes', label: 'When an actor crashes', when: isActors, options: [
          opt('supervisor', 'Its supervisor decides', 'Supervisors are part of the language: they start actors and know which ones to restart. Erlang, Elixir.'),
          opt('restart', 'It restarts itself', 'Every actor starts over with its first state, three times at most.'),
          opt('stop', 'It stops alone', 'The others keep running, and callers get an error.'),
          opt('escalate', 'Everything stops', 'A crash ends the program. Nothing is hidden.'),
        ],
      },
      {
        key: 'superviseStyle', label: 'Words in a supervisor', under: ['onCrash', 'supervisor'], when: (c) => isActors(c) && c.onCrash === 'supervisor', options: [
          opt('otp', 'one_for_one, transient', 'As in Erlang and Elixir'),
          opt('plain', 'one, on_crash', 'Everyday words'),
        ],
      },
      {
        key: 'monitoring', group: 'Crashes', label: 'Watching another actor', when: isActors, options: [
          opt('both', 'monitor and link', 'monitor hears that an actor ended. link makes two actors end together. Erlang, Elixir.'),
          opt('monitor', 'Only monitor', 'Actors can hear about each other, but never take each other down. Akka watch.'),
          opt('none', 'Neither', 'Others only notice when a call fails.'),
        ],
      },
      {
        key: 'downStyle', label: 'How a server hears it', under: ['monitoring'], when: (c) => isServer(c) && isMonitored(c), options: [
          opt('message', 'As a message', 'Down is handled like any other message. Akka.'),
          opt('handler', 'In its own handler', 'down stands apart from what callers may send, like handle_info.'),
        ],
      },
      {
        key: 'tasks', group: 'Running tasks', label: 'Work that gives a value back', when: canHaveTasks, options: [
          opt('none', 'Only through messages', 'Whoever needs the value starts a server and calls it, or is sent a message.'),
          opt('module', 'tasks.async, tasks.await', 'A function runs in an actor of its own, and whoever started it waits for what comes out. Elixir Task.'),
        ],
      },
      {
        key: 'sharedTables', group: 'Running tasks', label: 'Values that many actors look up', when: canHaveTasks, options: [
          opt('none', 'Ask who has them', 'One server has the values and answers one question after the other. Nothing is ever shared.'),
          opt('module', 'tables.get, tables.put', 'A table stands outside of all actors, and those who have it look at the same time. A View of it can only be read. ETS in Erlang and Elixir.'),
        ],
      },
      {
        key: 'sharing', group: 'Running tasks', label: 'Data sent to another task', when: hasTasks, options: [
          opt('copy', 'Copied', 'Every task has its own memory, collected on its own. Erlang.'),
          opt('share', 'Shared', 'No copying, but reference counts or the collector must work across threads. Go, Akka.'),
          opt('move', 'Handed over', 'The sender cannot use it afterwards. Rust, Pony.'),
        ],
      },
      {
        key: 'scheduling', group: 'Running tasks', label: 'How tasks share the processor', when: hasTasks, options: [
          opt('preempt', 'Everyone gets a turn', 'The compiler adds checks to loops and calls, so nobody can hog a core. Erlang, Go.'),
          opt('cooperate', 'Until they wait', 'Cheaper, but one endless loop blocks the others. Tokio, Lua.'),
          opt('threads', 'One system thread each', 'Nothing to build, but thousands of tasks get expensive. Java, C.'),
        ],
      },
      {
        key: 'programEnd', group: 'Running tasks', label: 'When main is done', options: [
          opt('exit', 'The program ends', 'Whatever still runs is cut off. Go, Rust, C.'),
          opt('wait', 'It waits for the rest', 'Until no task has anything left to do. JavaScript, Java.'),
        ],
      },
    ],
  },
  {
    id: 'packages', short: 'Packages', title: 'Package Management', sample: 'project',
    desc: 'Where other people\u2019s code comes from, which version you get, and where it is kept.',
    fields: [
      {
        key: 'manifest', label: 'Where dependencies are listed', options: [
          opt('toml', 'TOML file', 'Easy to read and edit by hand. Rust, Python.'),
          opt('json', 'JSON file', 'Easy for tools, no comments. JavaScript.'),
          opt('code', 'Build script', 'Written in the language itself. Zig, Swift.'),
          opt('none', 'In the import', 'No list: each import carries its version. Deno.'),
        ],
      },
      {
        key: 'registry', label: 'Where packages come from', options: [
          opt('central', 'Central registry', 'Short names, one place to search and to secure.'),
          opt('git', 'Git repositories', 'No server to run. Names are repository URLs.'),
        ],
      },
      {
        key: 'versioning', label: 'Which version is chosen', options: [
          opt('newest', 'Newest compatible', 'Picks up fixes by itself. Needs a lockfile. Cargo, npm.'),
          opt('minimal', 'Lowest that works', 'The same answer on every machine. Go.'),
          opt('exact', 'Exactly what was asked', 'Two versions can end up side by side.'),
        ],
      },
      {
        key: 'lockfile', label: 'Lockfile', options: [
          opt('lock', 'Written automatically', 'Records exact versions and checksums.'),
          opt('none', 'No lockfile', 'One file less, builds may differ over time.'),
        ],
      },
      {
        key: 'depStore', label: 'Where packages are stored', options: [
          opt('cache', 'Shared cache', 'One copy per machine. Cargo, Go.'),
          opt('project', 'Inside the project', 'Easy to inspect, uses more disk. npm.'),
          opt('vendor', 'Committed to the repository', 'Builds offline, makes the repository larger.'),
        ],
      },
    ],
  },
  {
    id: 'tooling', short: 'Tooling', title: 'Tooling', sample: 'project',
    desc: 'What people use every day around the compiler: commands, tests, formatting and editors.',
    fields: [
      {
        key: 'toolchain', label: 'Command line', options: [
          opt('single', 'One command', 'Build, test and format in one install. Go, Cargo.'),
          opt('separate', 'Separate tools', 'Each part can be replaced. C, Python.'),
        ],
      },
      {
        key: 'testing', label: 'Tests', options: [
          opt('blocks', 'test blocks', 'A word of its own, and a sentence says what is tested. Zig, Elixir.'),
          opt('functions', 'Test functions', 'Nothing new to learn: their name starts with test. Go, pytest.'),
          opt('none', 'Left to libraries', 'Smaller language, several competing frameworks.'),
        ],
      },
      {
        key: 'testPlace', label: 'Where tests stand', under: ['testing'], when: (c) => c.testing !== 'none', options: [
          opt('beside', 'Next to the code', 'Private functions can be tested too. Zig, Rust.'),
          opt('file', 'In a file next to it', 'users_test stands beside users, and the code has no tests in it. Go.'),
          opt('folder', 'In a tests folder', 'src holds only the program. Elixir, Gleam, Python.'),
        ],
      },
      {
        key: 'formatter', label: 'Formatter', options: [
          opt('canonical', 'One style, no options', 'Ends style debates. gofmt, Black.'),
          opt('configurable', 'Configurable', 'Each team picks its own style. rustfmt, Prettier.'),
          opt('none', 'Not included', 'Formatting is left to the community.'),
        ],
      },
      {
        key: 'editor', label: 'Editor support', options: [
          opt('lsp', 'Language server', 'Completion, errors and renames in every editor.'),
          opt('grammar', 'Highlighting only', 'A syntax file. Cheap, but no code intelligence.'),
        ],
      },
    ],
  },
  {
    id: 'docs', short: 'Documentation', title: 'Documentation', sample: 'docs',
    desc: 'How a program explains itself: where descriptions stand, what is in them, and what tools make of them.',
    fields: [
      {
        key: 'docComments', label: 'How something is described', options: [
          opt('lines', 'Doc comments', 'A comment with one more sign, line by line above what it describes. Rust, Gleam, C#.'),
          opt('block', 'Doc blocks', 'One comment with a beginning and an end. JSDoc, Javadoc, KDoc.'),
          opt('attribute', 'A @doc text', 'A text that belongs to the declaration, so a running program can read it too. Elixir.'),
          opt('none', 'Ordinary comments', 'Nothing to learn, and nothing for tools to read.'),
        ],
      },
      {
        key: 'docModule', label: 'Describing a whole module', when: describes, options: [
          opt('top', 'At the top of its file', 'The first thing a reader sees says what the file is for. Rust, Elixir, Go.'),
          opt('none', 'Not at all', 'Only declarations are described. What a module is for has to follow from its name.'),
        ],
      },
      {
        key: 'docFormat', label: 'What the text is written in', when: describes, options: [
          opt('markdown', 'Markdown', 'Code, lists and links look right in the editor and on a page. Rust, Elixir, Swift.'),
          opt('plain', 'Plain text', 'Reads the same everywhere, without signs in between. Go, for a long time.'),
        ],
      },
      {
        key: 'docParams', label: 'Parameters and results', when: describes, options: [
          opt('prose', 'In sentences', 'Only what the signature does not say already. Rust, Go, Elixir.'),
          opt('tags', 'With tags', '@param and @returns, which tools can check against the signature. JSDoc, Javadoc.'),
          opt('sections', 'Under headings', 'A list of arguments, and then the result. Python, Swift.'),
        ],
      },
      {
        key: 'docExamples', label: 'Examples in the text', when: describes, options: [
          opt('tested', 'They are tested', 'An example says what comes out, and the tests check it, so it cannot get old. Rust, Elixir, Python.'),
          opt('shown', 'They are only shown', 'Free to leave things out, and free to be wrong. JSDoc, Javadoc.'),
        ],
      },
      {
        key: 'docMissing', label: 'Something public without a description', when: describes, options: [
          opt('allow', 'Is fine', 'People describe what needs it. Go, Python.'),
          opt('warn', 'Is a warning', 'Nobody forgets it by accident, and nobody has to stop for it. C#, Swift linters.'),
          opt('error', 'Does not compile', 'Libraries are described completely, some of it with empty words.'),
        ],
      },
      {
        key: 'docOutput', label: 'Where people read it', when: describes, options: [
          opt('site', 'In the editor and on a website', 'One command makes pages with search and links. rustdoc, ExDoc, Javadoc.'),
          opt('markdown', 'In the editor and in Markdown files', 'The pages go into the repository, or into any site generator.'),
          opt('editor', 'Only in the editor', 'It shows up where the name is used. There is no page to send to anybody.'),
        ],
      },
    ],
  },
  {
    id: 'formats', short: 'Formats', title: 'Data as Text & Annotations', sample: 'formats',
    desc: 'How JSON and the like become values of a program, and what a program can note about its own types.',
    fields: [
      {
        key: 'decoding', label: 'Reading JSON', options: [
          opt('types', 'Right into a declared type', 'The type says what is expected, and the error says where something does not fit. serde in Rust, encoding/json in Go, Codable in Swift.'),
          opt('tree', 'Into a tree of values', 'Objects, lists and texts, which a program looks through itself. Elixir, Python, JavaScript.'),
          opt('none', 'With a package', 'The language knows nothing about formats. Lua, C.'),
        ],
      },
      {
        key: 'missingField', label: 'A field that is missing in the text', under: ['decoding', 'types'], when: readsTypes, options: [
          opt('option', 'Is its default value, or None', 'Old data stays readable when a type gets another field. Without a default or an Option it is an error. serde, Codable.'),
          opt('error', 'Is always an error', 'Whoever writes the data has to write everything, null as well.'),
        ],
      },
      {
        key: 'extraField', label: 'A field that the type does not have', under: ['decoding', 'types'], when: readsTypes, options: [
          opt('ignore', 'Is left out', 'The other side can add fields without breaking anybody. serde, Go, Swift.'),
          opt('error', 'Is an error', 'Finds a name that is spelled wrong, and breaks with every new field. Dhall, Jackson.'),
        ],
      },
      {
        key: 'fieldSpelling', label: 'What fields are called there', under: ['decoding', 'types'], when: readsTypes, options: [
          opt('same', 'Like in the program', 'Searching for a name finds it everywhere. serde, Jackson.'),
          opt('camel', 'In camelCase', 'What most services on the web use, whatever the language does itself.'),
          opt('snake', 'In snake_case', 'What databases and many services use.'),
        ],
      },
      {
        key: 'shapeTag', label: 'A type with several shapes', under: ['decoding', 'types'], when: readsTypes, options: [
          opt('type', 'A field says which one', '{"type": "Card", "number": 4}. Easy to read for other languages, but no field can be called type. TypeScript, OpenAPI.'),
          opt('outer', 'Its name stands around it', '{"Card": {"number": 4}}. Works for any field, and is one level deeper. serde by default.'),
        ],
      },
      {
        key: 'annotations', label: 'Notes about types and fields', when: canNote, options: [
          opt('typed', 'Declared annotations', '@json.Name("userName") before a field. An annotation is declared with its parameters, so a mistake in one does not compile. Java, C#, Kotlin.'),
          opt('none', 'Not possible', 'Another name in JSON needs a type of its own, and a function that converts. Gleam, Elm.'),
        ],
      },
      {
        key: 'reflection', label: 'Looking at types while running', under: ['annotations', 'typed'], when: hasNotes, options: [
          opt('build', 'Reading them and making values', 'Libraries can fill any type themselves, like json does. Only data: nothing is called by its name, and no value changes. Go, Java, C#.'),
          opt('read', 'Only reading them', 'Libraries see fields, types and annotations, for tables and forms.'),
          opt('none', 'Not possible', 'Annotations are for the compiler and its own library. Rust, Haskell.'),
        ],
      },
      {
        key: 'fieldValues', label: 'A field on its own', under: ['annotations', 'typed'], when: hasServices, options: [
          opt('none', 'Only by its name', 'A library that needs a field gets a text, and a wrong one shows when the program runs.'),
          opt('typed', 'User.age', 'The field itself, as a value that knows its type: a `FieldOf` of the user and of a number. So a library can take a field and a value for it, and a wrong name or a mix-up does not compile. Close to key paths in Swift and to Kotlin\'s User::age.'),
        ],
      },
    ],
  },
  {
    id: 'library', short: 'Library', title: 'Standard Library & Evolution', sample: 'async',
    desc: 'What comes with the language, what it can reach outside, and how it may change later.',
    fields: [
      {
        key: 'stdlib', label: 'What comes with the language', options: [
          opt('large', 'Files and network too', 'Most programs need no packages. Go, Python.'),
          opt('small', 'Only the basics', 'Files and network are packages, which can improve on their own. Rust, Gleam, Lua.'),
        ],
      },
      {
        key: 'stdlibNames', label: 'Where its functions stand', when: (c) => c.blocks !== 'sexpr', options: [
          opt('global', 'Everywhere, by their own name', 'print(x), map(list, f). Short, but every name is taken in every program. Python, PHP.'),
          opt('modules', 'In modules', 'io.print(x), lists.map(list, f). Only what makes a value or crashes stands on its own. Elixir, Erlang.'),
        ],
      },
      {
        key: 'stdlibImport', label: 'Using one of these modules', when: canImportLibrary, options: [
          opt('always', 'They are always there', 'A small program starts with its first line. Where a name comes from is only known by heart. Elixir, Erlang.'),
          opt('import', 'They are imported', 'import io at the top, like any other module. The first lines of a file say whether it touches files or the network. Go, Python, Gleam.'),
        ],
      },
      {
        key: 'services', label: 'Programs that run as a service', when: runsLibrary, options: [
          opt('none', 'Leave it to packages', 'The language comes with what every program needs. Servers, databases and command lines are made by others, who can be faster than the language.'),
          opt('built', 'All of it comes along', 'An HTTP server with WebSockets, TCP, SQLite, a store, jobs, YAML, rules for data, cryptography, command lines, logs and metrics, all made of the actors and types of the language. Erlang, Go.'),
        ],
      },
      {
        key: 'libraryCalls', label: 'Calling them on a value', when: (c) => c.blocks !== 'sexpr', options: [
          opt('value', 'Also as list.length()', 'A chain reads from left to right, but looks like methods, and there are two ways to say the same. D, Nim, JavaScript.'),
          opt('function', 'Only as functions', 'length(list), or list |> length(). A dot stands before a field or after a module, and nowhere else. Elixir, Gleam, F#.'),
        ],
      },
      {
        key: 'ffi', label: 'Calling C', options: [
          opt('extern', 'Declared with extern', 'Then a C function is called like any other. Rust, Zig.'),
          opt('library', 'Blocks for each library', 'A block names the library, its functions and the types that only C can make. What C writes to a pointer comes back as a part of the result. Swarm.'),
          opt('none', 'Not possible', 'Safe and portable, but everything has to be written again.'),
        ],
      },
      {
        key: 'metaprogramming', label: 'Code that writes code', options: [
          opt('none', 'Not possible', 'Code does what it says. Go, Gleam.'),
          opt('macros', 'Macros', 'Programs can add their own syntax. Lisp, Rust, Elixir.'),
          opt('comptime', 'Ordinary code, run while compiling', 'Results are part of the finished program. Zig.'),
        ],
      },
      {
        key: 'evolution', label: 'When the language changes', options: [
          opt('edition', 'Editions', 'Each project names the year it was written for, and old ones keep working. Rust.'),
          opt('stable', 'Never breaks', 'Whatever compiles today always will. Go, C.'),
          opt('semver', 'Major versions', 'Mistakes can be fixed, and projects have to migrate. Python, Swift.'),
        ],
      },
    ],
  },
  {
    id: 'blueprint', short: 'Blueprint', title: 'Language Blueprint & Next Steps',
    desc: 'Every decision on one page, and the order to build them in.',
    fields: [],
  },
];

export const FIELDS = STEPS.flatMap((s) => s.fields.map((f) => ({ ...f, step: s.id })));
export const CHOICE_FIELDS = FIELDS.filter((f) => f.options);
const FIELD_BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));

export const DNA_KEYS = ['paradigm', 'execution', 'blocks', 'typing', 'memory', 'errors', 'nullSafety', 'concurrency'];

export const fieldOf = (key) => FIELD_BY_KEY.get(key);
/** False for decisions that do not exist in this design, like mailboxes without actors. */
export const applies = (key, cfg) => fieldOf(key).when?.(cfg) ?? true;

export function labelOf(key, cfg) {
  const field = FIELD_BY_KEY.get(key);
  if (!field?.options) return String(cfg[key] ?? '');
  return field.options.find((o) => o.value === cfg[key])?.label ?? String(cfg[key]);
}

export const cleanName = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32);
/** A color of its own, like #64906c. Without one it follows from the design. */
export const cleanColor = (v) => (/^#[0-9a-f]{6}$/i.test(v ?? '') ? v.toLowerCase() : '');
export const cleanExt = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);

/** What an option means in this design. Handing data over changes little where nothing can change. */
export const meaningOf = (key, cfg) => (key === 'sharing' && cfg.mutability === 'pure_immutable'
  ? { copy: 'Every task has its own memory, collected on its own. Programs cannot tell, because nothing ever changes.', share: 'Every task reads the same data. That is safe, because nothing ever changes.', move: 'The data moves without being copied, and is copied only if the sender still needs it. Programs cannot tell, because nothing ever changes.' }[cfg.sharing]
  : fieldOf(key).options.find((o) => o.value === cfg[key])?.desc ?? '');

/** Something worth knowing about a setting that does have an effect. */
export const remarkOn = (key, cfg) => (key === 'annotations' && hasNotes(cfg) && cfg.reflection !== 'none' && !hasServices(cfg) ? 'Looking at types while running is only written down here. The simulator has the module `reflection` together with the library for services.' : key === 'services' && hasServices(cfg) ? 'The simulator runs all of it in memory. A request to an address of the program itself reaches its server. Other hosts cannot be reached, and it does not know SQL.' : key === 'decoding' && cfg.decoding === 'types' && !readsTypes(cfg)
  ? 'The simulator shows this where types are checked before a program runs, the library has modules, errors are a Result, and what may be missing is an Option.' : key === 'sharing' && cfg.mutability === 'pure_immutable' ? 'Nothing ever changes here, so programs cannot tell the difference. This decides how the runtime manages memory.' : null);

/** Accepts anything, returns a complete valid config. Unknown keys and values are dropped. */
export function normalizeConfig(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {
    name: cleanName(src.name) || DEFAULT_CONFIG.name,
    ext: cleanExt(src.ext) || DEFAULT_CONFIG.ext,
    ...(cleanColor(src.color) && { color: cleanColor(src.color) }),
  };
  for (const f of CHOICE_FIELDS) {
    out[f.key] = f.options.some((o) => o.value === src[f.key]) ? src[f.key] : DEFAULT_CONFIG[f.key];
  }
  // Designs from before this was a choice started at the top where that is customary.
  if (!src.entryPoint) out.entryPoint = out.execution === 'interpreted' || out.typing === 'dynamic' ? 'top' : 'main';
  // The same for data: how values were made followed from the data model, and only one model had variants.
  if (src.dataModel) {
    if (!src.construct) out.construct = out.dataModel !== 'struct_trait' ? 'order' : out.blocks === 'braces' ? 'braces' : 'names';
    if (!src.newWord) out.newWord = { braces: 'word', keywords: 'method' }[out.blocks] ?? 'none';
    if (!src.variants) out.variants = 'none';
  }
  // Test functions always had files of their own.
  if (src.testing === 'functions' && !src.testPlace) out.testPlace = 'file';
  return out;
}

/** True if type annotations appear anywhere in this language's source. */
export const hasTypes = (cfg) => cfg.typing !== 'dynamic' && cfg.typeSyntax !== 'none';

/** C functions stand in a block for their library. That needs types, and `Out[Int]` for what C writes. */
export const hasCLibraries = (cfg) => cfg.ffi === 'library' && hasTypes(cfg) && cfg.generics !== 'none' && cfg.returnArrow !== 'none' && cfg.blocks !== 'sexpr';
/** Each C function has a declaration of its own. */
export const hasExtern = (cfg) => cfg.ffi !== 'none' && !hasCLibraries(cfg);

/** Explains why a field currently changes nothing, or null when it is live. */
export function inactiveReason(key, cfg) {
  const lisp = cfg.blocks === 'sexpr';
  switch (key) {
    case 'semicolons':
      return lisp ? 'No effect: S-expressions end with a parenthesis.' : null;
    case 'assignOp':
      return lisp ? 'No effect: S-expressions bind with a form, not an operator.' : null;
    case 'shortFn':
      return lisp ? 'No effect: S-expressions have one form for every function.' : null;
    case 'lambda':
      return lisp ? 'No effect: S-expressions always write (fn [x] ...).' : null;
    case 'matchArrow':
      return lisp ? 'No effect: S-expressions put each pattern and result in one list.' : null;
    case 'elseIf':
      return lisp ? 'No effect: S-expressions use one cond form.' : null;
    case 'conditional':
      return lisp ? 'No effect: in S-expressions, if always has a value.' : null;
    case 'awaitStyle':
      return lisp ? 'No effect: S-expressions always write (await x).' : null;
    case 'channelOps':
      return cfg.channelOps === 'arrow' && cfg.assignOp === '<-' && !lisp ? 'The arrow already assigns, so channels use methods instead.' : null;
    case 'update':
      return lisp && cfg.update !== 'none' ? 'S-expressions always write (assoc tea :price 5).' : null;
    case 'maps':
      return lisp ? 'No effect: S-expressions always write (dict "tea" 3).' : null;
    case 'newWord':
      return lisp ? 'No effect: in S-expressions, making an object looks like any call.' : null;
    case 'variants':
      return lisp && cfg.variants !== 'none' ? 'S-expressions always write (deftype Shape ...).' : null;
    case 'construct':
      if (lisp && cfg.construct === 'braces') return 'S-expressions have no braces, so this is (Point :x 1 :y 2).';
      return cfg.construct === 'braces' && cfg.dataModel === 'class_oop' && cfg.newWord === 'method' && !lisp ? 'Point.new(...) has its own parentheses, so the names go in there.' : null;
    case 'evolution':
      return cfg.manifest === 'none' && cfg.evolution !== 'stable' ? 'There is no project file here to write it in.' : null;
    case 'actorState':
      return cfg.mutability === 'pure_immutable' && cfg.actorState === 'assign' ? 'Nothing can be reassigned here, so handlers always set the next state.' : null;
    case 'inference':
    case 'typeSyntax':
      return cfg.typing === 'dynamic' ? 'No effect: dynamic typing has no annotations.' : null;
    case 'returnArrow':
    case 'generics':
      return hasTypes(cfg) ? null : 'No effect: this language writes no types in source.';
    case 'ffi':
      return cfg.ffi !== 'library' || hasCLibraries(cfg) ? null : cfg.blocks === 'sexpr' ? 'S-expressions declare each C function by itself: (extern name [...]).' : 'Blocks need written types, results and generics, so each C function is declared by itself.';
    case 'compatibility':
      return cfg.typing === 'dynamic' ? 'No effect on checking: dynamic typing decides at run time.' : null;
    default:
      return null;
  }
}
