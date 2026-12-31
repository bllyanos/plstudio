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
  matching: 'match', matchArrow: 'fat', armGuard: 'when', listPattern: 'bar', wholePattern: 'none', orPattern: 'none', joinPattern: 'none', bytesPattern: 'none', elseIf: 'else_if', conditional: 'if_expr', guards: 'none',
  loops: 'for_in', rangeSyntax: 'inclusive', indexed: 'pair', loopParts: 'name', comprehension: 'none', forever: 'loop', loopExit: 'plain',
  dataModel: 'struct_trait', productForm: 'variant', traits: 'none', shapeForm: 'own', methodPlace: 'apart', inheritance: 'open', newWord: 'word', variants: 'enum',
  construct: 'braces', fieldNames: 'always', fieldShorthand: 'on', fieldRest: 'marked', fieldDefaults: 'on', update: 'spread', typeAlias: 'alias',
  openFiles: 'value', equality: 'content', ordering: 'none', nothing: 'unit', copying: 'share', fieldChange: 'variable', visibility: 'pub_keyword', fieldPrivacy: 'all',
  maps: 'call', sets: 'none', indexing: 'crash',
  moduleUnit: 'file', importStyle: 'qualified', resolution: 'relative', cycles: 'forbid', entryPoint: 'main',
  memory: 'gc', cleanup: 'defer', errors: 'result', unusedResult: 'error',
  concurrency: 'async_await', awaitStyle: 'prefix', channelOps: 'arrow',
  actorForm: 'server', actorWord: 'server', handlers: 'split', protocol: 'checked', protocols: 'none', messageSyntax: 'operator', messageTypes: 'fixed', delegation: 'none', laterReplies: 'none', startHandler: 'none', takenNames: 'crash', nodeNames: 'own', messageWords: 'none', emptyMessage: 'parens', messageCalls: 'none', tasks: 'none', sharedTables: 'none', addressKind: 'none', actorAddress: 'ref', actorState: 'next', replyStyle: 'value', addressForm: 'call', mailbox: 'unbounded', onCrash: 'supervisor', superviseStyle: 'otp',
  monitoring: 'both', downStyle: 'message', askResult: 'crash', askTimeout: 'limit', lostMessage: 'drop', unknownMessage: 'crash',
  sharing: 'copy', scheduling: 'preempt', programEnd: 'wait',
  manifest: 'toml', registry: 'central', depStore: 'project', versioning: 'newest', lockfile: 'lock',
  toolchain: 'single', testing: 'blocks', testPlace: 'beside', formatter: 'canonical', editor: 'lsp',
  docComments: 'lines', docModule: 'top', docFormat: 'markdown', docParams: 'prose', docExamples: 'shown', docMissing: 'allow', docOutput: 'site',
  decoding: 'tree', missingField: 'option', extraField: 'ignore', fieldSpelling: 'same', shapeTag: 'type', annotations: 'none', reflection: 'none', fieldValues: 'none',
  stdlib: 'large', stdlibNames: 'global', stdlibImport: 'always', services: 'none', libraryCalls: 'value', ffi: 'extern', metaprogramming: 'none', evolution: 'edition',
});

const opt = (value, label, desc) => ({ value, label, desc });
/** Texts say "server" for what a design with the keyword `actor` calls an actor. Machines, and what speaks HTTP, stay servers. */
export const sayActor = (text, c) => (c.actorWord !== 'actor' || !isServer(c) ? text
  : text.replace(/(?<!(?:HTTP|[Ww]eb|[Ll]anguage|mail|other|another|No) )\b([Aa] )?([Ss])erver(s?)\b(?![-(.]\w)/g, (_, a, s, many) => `${{ 'a ': 'an ', 'A ': 'An ' }[a] ?? ''}${s === 'S' ? 'A' : 'a'}ctor${many}`));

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
/** Whether a function without a name can do nothing but send a message: `() -> cast Add(1) on counter`. */
export const sendsBehindArrow = (c) => c.concurrency === 'actors' && c.messageSyntax === 'operator' && c.lambda !== 'named' && c.blocks !== 'sexpr';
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
/** `"a" or "b" -> ...`: one branch for several patterns. */
export const splitsPatterns = (c) => hasPatterns(c) && c.orPattern === 'or';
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
      { key: 'command', kind: 'text', label: 'Command', placeholder: 'from the name', maxLength: 32 },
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
        key: 'backend', label: 'Compiler backend', under: ['execution', 'aot'], when: (c) => c.execution === 'aot', options: [
          opt('llvm', 'LLVM', 'Fastest programs, slowest builds. Rust, Swift'),
          opt('cranelift', 'Cranelift', 'Quicker builds, slower programs. Wasmtime'),
          opt('both', 'Cranelift + LLVM', 'Quick debug builds, fast releases'),
          opt('qbe', 'QBE', 'Small and simple, basic optimization. Hare'),
          opt('own', 'Custom backend', 'Full control, but every architecture is extra work. Go'),
        ],
      },
      {
        key: 'target', label: 'Target language', under: ['execution', 'transpiled'], when: (c) => c.execution === 'transpiled', options: [
          opt('js', 'JavaScript', 'Runs in every browser, on one thread. TypeScript, Elm'),
          opt('go', 'Go', 'Brings goroutines, a garbage collector and a network library. Borgo'),
          opt('rust', 'Rust', 'Fast and without a garbage collector, but its borrow checker checks the output too'),
          opt('c', 'C', 'Runs everywhere, with a minimal standard library. Nim'),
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
        key: 'naming', label: 'Naming convention', options: [
          opt('camel', 'camelCase', 'JavaScript, Java, Swift.'),
          opt('snake', 'snake_case', 'Python, Rust, C.'),
          opt('kebab', 'kebab-case', 'Lisp family. Minus needs spaces around it.'),
        ],
      },
    ],
  },
  {
    id: 'variables', short: 'Variables', title: 'Bindings, Mutability & Nullability',
    desc: 'How values are bound to names, whether bindings are mutable, and how a missing value is expressed.',
    fields: [
      {
        key: 'varKeyword', label: 'Binding keyword', options: [
          opt('let', 'let', 'Rust, Swift, JavaScript.'),
          opt('var', 'var', 'Go, C#.'),
          opt('val', 'val', 'Scala, Kotlin. Mutable bindings use var.'),
          opt('def', 'def', 'Clojure, Groovy.'),
          opt('none', 'Implicit', 'The first assignment declares the variable, as in Python.'),
        ],
      },
      {
        key: 'mutability', label: 'Mutability', options: [
          opt('immutable_default', 'Immutable by default', 'Mutability needs an extra keyword.'),
          opt('mutable_default', 'Mutable by default', 'Any binding can be reassigned.'),
          opt('pure_immutable', 'Purely immutable', 'No reassignment anywhere in the language.'),
        ],
      },
      {
        key: 'rebinding', label: 'Shadowing', when: (c) => !(c.varKeyword === 'none' && c.mutability === 'mutable_default'), options: [
          opt('shadow', 'Anywhere', 'Also in an inner block, where the new binding goes out of scope at the end. The old value itself never changes. Rust, Elixir, Gleam.'),
          opt('block', 'Only in the same block', 'A name can be rebound step by step, but a loop or an if cannot shadow an outer variable.'),
          opt('forbid', 'Not allowed', 'Inside a function, a name has one binding. Zig, Erlang.'),
        ],
      },
      {
        key: 'unusedName', label: 'Unused variables', options: [
          opt('warn', 'Warning', 'The program still runs. This is how Rust and Elixir notice accidental shadowing.'),
          opt('error', 'Compile error', 'Strict, also while trying something out. Go, Zig.'),
          opt('allow', 'Allowed', 'Left to a linter. Python, JavaScript.'),
        ],
      },
      {
        key: 'unusedMark', label: 'Marking a variable as unused', under: ['unusedName', 'error'], options: [
          opt('underscore', 'A leading underscore', 'Short, but the variable has to be renamed once it is used. Rust, Elixir, Gleam.'),
          opt('comment', 'A comment: --ignore', 'At the end of the line, with room for a reason. The name stays the same. Like eslint-disable-line.'),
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
        key: 'nullSafety', label: 'Nullability', options: [
          opt('option', 'Option<T>', 'Some / None, unwrapped explicitly.'),
          opt('nullable', 'T?', 'Nullable types with ?? and ?. operators.'),
          opt('classic_null', 'null / nil', 'Any reference may be null.'),
        ],
      },
    ],
  },
  {
    id: 'types', short: 'Types', title: 'Type System Design',
    desc: 'What is checked at compile time, and how much the author has to annotate.',
    fields: [
      {
        key: 'typing', label: 'Typing discipline', options: [
          opt('static', 'Static', 'Checked at compile time.'),
          opt('dynamic', 'Dynamic', 'Checked at runtime.'),
          opt('gradual', 'Gradual', 'Annotate the boundaries, leave the rest dynamic.'),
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
        key: 'typeSyntax', label: 'Type annotation syntax', options: [
          opt('colon_suffix', 'x: Int', 'Name first, type after a colon.'),
          opt('prefix', 'Int x', 'Type first, C-style.'),
          opt('none', 'No annotations', 'Types never appear in source.'),
        ],
      },
      {
        key: 'compatibility', label: 'Type compatibility', options: [
          opt('nominal', 'Nominal', 'Types match by declared name.'),
          opt('structural', 'Structural', 'Types match by structure.'),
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
        key: 'bounds', label: 'Bounds on type parameters', under: ['generics'], when: (c) => hasTypes(c) && c.generics !== 'none', options: [
          opt('named', 'Declared in the signature', 'T: Ord can be compared, T: Num can be added. Rust, Haskell, Swift.'),
          opt('none', 'No bounds', 'The caller passes in the functions that are needed. Gleam, OCaml.'),
          opt('late', 'Checked at instantiation', 'The body is type-checked again for every type it is used with. C++, Zig.'),
        ],
      },
    ],
  },
  {
    id: 'values', short: 'Primitives', title: 'Primitive Types: Numbers & Strings', sample: 'values',
    desc: 'Which primitive types are built in, and how they behave in edge cases. Programs rely on these answers, so they are hard to change later.',
    fields: [
      {
        key: 'intSizes', group: 'Numbers', label: 'Integer types', options: [
          opt('one', 'Only Int', 'One integer type for everything. Python, Gleam, Elixir.'),
          opt('sized', 'Int and fixed-size integers', 'Also I8 to I64 and U8 to U64, for files, networks and C. Rust, Go, Swift.'),
        ],
      },
      {
        key: 'intOverflow', group: 'Numbers', label: 'Integer overflow', options: [
          opt('checked', 'Crash', 'Int has 64 bits, and overflow is a crash. Swift.'),
          opt('wrap', 'Wraparound', 'Int has 64 bits, and the largest value is followed by the smallest. Java, Go.'),
          opt('big', 'Arbitrary precision', 'Int has no limit, at the cost of speed. Python, Erlang.'),
        ],
      },
      {
        key: 'division', group: 'Numbers', label: 'Integer division', options: [
          opt('int', 'Gives an Int', 'Int / Int stays Int, and the remainder is dropped. C, Rust, Go.'),
          opt('float', 'Gives a Float', 'div(7, 2) is the integer division. Python, JavaScript.'),
        ],
      },
      {
        key: 'intRounding', label: 'Rounding of negative quotients', under: ['division'], options: [
          opt('zero', 'Truncated, towards zero', 'The remainder has the sign of the dividend, so -7 % 2 is -1. C, Rust, Go, Java.'),
          opt('down', 'Floored, towards negative infinity', 'The remainder has the sign of the divisor, so -7 % 2 is 1. Python, Ruby.'),
        ],
      },
      {
        key: 'numberMix', group: 'Numbers', label: 'Mixing Int and Float', options: [
          opt('auto', 'Implicit conversion', 'Int becomes Float, but large integers may lose precision. C, Java, Python.'),
          opt('explicit', 'Explicit conversion', 'The literal 2 still fits every number type, a variable has to be converted. Go, Swift.'),
        ],
      },
      {
        key: 'floatZero', group: 'Numbers', label: 'Float division by zero', options: [
          opt('crash', 'Crash', 'The mistake shows where it happens. Python, Erlang.'),
          opt('infinity', 'Infinity', 'IEEE 754, as in hardware. 0.0 / 0.0 is NaN. C, Rust, Go.'),
        ],
      },
      {
        key: 'decimals', group: 'Numbers', label: 'Decimal numbers', options: [
          opt('none', 'Not built in', 'Money is an integer number of cents, or comes from a package. C, Go, Rust.'),
          opt('builtin', 'A Decimal type', 'Slower than Float, but exact. C#, Swift, SQL.'),
        ],
      },
      {
        key: 'interpolation', group: 'Strings', label: 'String interpolation', options: [
          opt('none', 'None', 'Strings are concatenated, and other values need str(...). Gleam, Go.'),
          opt('dollar', 'Dollar and braces', 'JavaScript, Kotlin, Dart.'),
          opt('hash', 'Hash and braces', 'Ruby, Elixir.'),
          opt('braces', 'Only braces', 'Shortest, but a literal brace has to be escaped. Python, C#.'),
        ],
      },
      {
        key: 'concat', group: 'Strings', label: 'String and list concatenation', options: [
          opt('plus', 'a + b', 'The addition operator is overloaded. Java, Python, Rust.'),
          opt('angle', 'a <> b', '+ is only for numbers. Elixir, Gleam.'),
          opt('double', 'a ++ b', '+ is only for numbers. Haskell, Zig.'),
        ],
      },
      {
        key: 'textUnit', group: 'Strings', label: 'Character unit', options: [
          opt('grapheme', 'Grapheme cluster', 'What a reader sees as one character, so any emoji counts as one. Swift, Elixir.'),
          opt('codepoint', 'Unicode code point', 'Simple and fast, but some emoji count as several. Python.'),
          opt('byte', 'Byte', 'Fastest, but only right for ASCII. C, Go, Rust.'),
        ],
      },
      {
        key: 'charType', label: 'Character type', under: ['textUnit'], when: (c) => c.textUnit !== 'byte', options: [
          opt('text', 'A String of length one', 'One type fewer to learn, and both quotes mean the same. Python, JavaScript, Gleam.'),
          opt('char', 'Char', '\'a\' is a Char and "a" is a String. Rust, Java, Haskell.'),
        ],
      },
      {
        key: 'textAccess', group: 'Strings', label: 'String indexing', options: [
          opt('direct', 'Like a list', 'Indexing and iteration work on strings as well. Python, Go, Swift.'),
          opt('functions', 'Through a list of characters', 'chars(...) makes the list, so nobody expects O(1) access. Rust, Gleam, Elixir.'),
        ],
      },
      {
        key: 'rawText', group: 'Strings', label: 'Raw strings', options: [
          opt('none', 'None', 'A backslash in a regular expression or a path is escaped. Java.'),
          opt('prefix', 'r"..."', 'A backslash is literal there, and an unknown escape sequence in any other string is an error. Python, Rust.'),
        ],
      },
      {
        key: 'bytesType', group: 'Strings', label: 'Binary data', options: [
          opt('own', 'A Bytes type', 'Compact, with b"..." literals. Python, Elixir, C#.'),
          opt('list', 'A list of integers', 'No new type. Every integer is from 0 to 255. Go, Rust.'),
        ],
      },
      {
        key: 'htmlText', group: 'Strings', label: 'HTML templates', when: hasServices, options: [
          opt('none', 'Plain strings', 'Every value is escaped by hand, and a forgotten one allows cross-site scripting (XSS). PHP, ERB.'),
          opt('prefix', 'html"..."', 'A type of its own, which escapes every interpolated value. A value where escaping is not enough, like in a script, does not compile. JSX, HEEx, html/template in Go.'),
        ],
      },
    ],
  },
  {
    id: 'functions', short: 'Functions', title: 'Functions',
    desc: 'How functions are declared, what they return and how calls are combined.',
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
        key: 'fnClauses', label: 'Function clauses', options: [
          opt('clauses', 'Multiple clauses', 'Clauses have patterns for parameters and are tried from top to bottom. Elixir, Haskell.'),
          opt('one', 'One body', 'The function branches on its arguments itself. Rust, Go, Python.'),
        ],
      },
      {
        key: 'shortFn', label: 'One-line functions', options: [
          opt('block', 'Like a block', 'The usual block, opened and closed on one line. Elixir, Python.'),
          opt('equals', 'Like a binding', 'An expression body after the same sign as for a variable. Kotlin, Scala, Haskell.'),
          opt('arrow', 'After an arrow', 'An expression body after `=>`. C#, Dart.'),
          opt('none', 'No short form', 'Every function has a block over several lines. Go, Rust.'),
        ],
      },
      {
        key: 'lambda', label: 'Anonymous functions', options: [
          opt('fat', 'x => …', 'A fat arrow. JavaScript, C#, Scala.'),
          opt('thin', 'x -> …', 'A thin arrow. Java, Haskell, Julia.'),
          opt('bars', '|x| …', 'Parameters between bars. Rust, Ruby.'),
          opt('named', 'Like any function', 'The usual function syntax, only without a name. Go, Erlang, Gleam.'),
        ],
      },
      {
        key: 'lambdaParts', label: 'Tuple parameters of anonymous functions', when: (c) => c.blocks !== 'sexpr', options: [
          opt('none', 'One name', 'The first line destructures the tuple, or a match does.'),
          opt('tuple', 'Destructured', 'Several names destructure one tuple, and next to other parameters it has parentheses of its own, to any depth. Loops that destructure tuples go as deep. Kotlin, close to Rust and Elixir.'),
        ],
      },
      {
        key: 'returnStyle', label: 'Return style', options: [
          opt('implicit', 'Last expression', 'The last expression is the return value.'),
          opt('explicit', 'return keyword', 'Every return value is written out with return.'),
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
        key: 'callStyle', label: 'Argument passing', options: [
          opt('positional', 'Positional', 'One way to call a function. C, Go, Erlang.'),
          opt('named', 'Positional or named', 'Parameters can also have default values. Python, Kotlin, C#.'),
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
    desc: 'How a program branches and matches patterns.',
    fields: [
      {
        key: 'matching', label: 'Branching', options: [
          opt('match', 'match', 'Exhaustive pattern matching, usable as an expression.'),
          opt('switch', 'switch / case', 'Statement-style branching, no fallthrough.'),
          opt('if_only', 'if / else only', 'One way to branch, smallest grammar.'),
        ],
      },
      {
        key: 'matchArrow', label: 'Separator in match arms', under: ['matching', 'match'], when: hasArms, options: [
          opt('fat', '=>', 'Rust, C#'),
          opt('thin', '->', 'OCaml, Kotlin'),
          opt('colon', ':', 'Dart'),
        ],
      },
      {
        key: 'armGuard', label: 'Pattern guards', when: hasPatterns, options: [
          opt('when', 'n when n > 0', 'A keyword of its own. Elixir, C#, OCaml.'),
          opt('if', 'n if n > 0', 'No new keyword. Rust, Python, Scala.'),
          opt('none', 'No guards', 'An arm only has a pattern, and its body tests the rest.'),
        ],
      },
      {
        key: 'listPattern', label: 'Head and tail of a list', when: hasPatterns, options: [
          opt('bar', '[first | rest]', 'Elixir, Erlang, Prolog.'),
          opt('spread', '[first, ..rest]', 'Gleam. JavaScript and Rust look similar.'),
        ],
      },
      {
        key: 'wholePattern', label: 'As-patterns', when: hasPatterns, options: [
          opt('none', 'Not possible', 'Bind the value first, and destructure it inside.'),
          opt('as', 'Circle(r) as shape', 'Reads like a sentence. Python, Gleam, OCaml, F#.'),
          opt('equals', 'Circle(r) = shape', 'No new keyword, but `=` then has two meanings. Elixir, Erlang.'),
        ],
      },
      {
        key: 'orPattern', label: 'Or-patterns', when: hasPatterns, options: [
          opt('none', 'Not possible', 'Every pattern has a branch of its own. Erlang, Elixir.'),
          opt('or', '1 or 2', 'One branch for several patterns, with the same variables in each. C# writes it like this, and Rust, Python and Gleam use `|`.'),
        ],
      },
      {
        key: 'joinPattern', label: 'String prefix patterns', when: (c) => hasPatterns(c) && c.blocks !== 'sexpr', options: [
          opt('none', 'With functions', 'A condition tests the prefix, and slicing takes the rest.'),
          opt('join', '"GET " + path', 'Concatenation as a pattern. One part is a variable, with a literal before it, after it or both. Elixir and Gleam only match a prefix.'),
        ],
      },
      {
        key: 'bytesPattern', label: 'Binary patterns', when: (c) => hasPatterns(c) && c.blocks !== 'sexpr' && c.bytesType === 'own', options: [
          opt('none', 'With functions', 'Every byte is read by its index. Go, Python.'),
          opt('typed', '<<size: U16, data: Bytes(size)>>', 'Each segment has a name and a type for its encoding. The same syntax constructs bytes. After the bit syntax of Erlang, Elixir and Gleam.'),
        ],
      },
      {
        key: 'elseIf', label: 'Else-if keyword', options: [
          opt('else_if', 'else if', 'Two words, no new keyword. C, Rust, Go.'),
          opt('elif', 'elif', 'One short keyword. Python, shell.'),
          opt('elsif', 'elsif', 'Reads almost like English. Ruby, Perl, Ada.'),
        ],
      },
      {
        key: 'conditional', label: 'Conditional expressions', options: [
          opt('if_expr', 'if is an expression', 'One construct for statements and values. Rust, Kotlin.'),
          opt('ternary', 'c ? a : b', 'Compact, hard to read when nested. C, JavaScript.'),
          opt('postfix', 'a if c else b', 'The usual value comes first. Python.'),
        ],
      },
      {
        key: 'guards', label: 'Early exit', options: [
          opt('none', 'A plain if', 'Test for the bad case and return.'),
          opt('guard', 'guard', 'States what must hold, and has to leave the scope otherwise. Swift.'),
          opt('unless', 'unless', 'An if that runs when the condition is false. Ruby.'),
        ],
      },
    ],
  },
  {
    id: 'iteration', short: 'Iteration', title: 'Iteration Style', sample: 'flow',
    desc: 'How a program loops, and how it iterates over a collection.',
    fields: [
      {
        key: 'loops', label: 'Primary loop', options: [
          opt('for_in', 'for x in iter', 'Iterate any collection.'),
          opt('c_for', 'for (i = 0; ...)', 'Explicit counter, C-style.'),
          opt('functional', 'Higher-order functions', 'map, filter, reduce and recursion.'),
        ],
      },
      {
        key: 'rangeSyntax', label: 'Range syntax', options: [
          opt('inclusive', '1..3', 'Both ends are included. Ruby, Kotlin.'),
          opt('exclusive', '1..<4', 'The end is excluded, and it shows. Swift.'),
          opt('call', 'range(1, 4)', 'An ordinary function, no new syntax. Python.'),
        ],
      },
      {
        key: 'indexed', label: 'Looping with an index', under: ['loops', 'for_in'], when: (c) => c.loops === 'for_in', options: [
          opt('pair', 'for i, x in items', 'The index is built into the loop. Go, Odin.'),
          opt('enumerate', 'enumerate(items)', 'A function pairs each item with its index. Python, Rust.'),
        ],
      },
      {
        key: 'loopParts', label: 'Destructuring in loops', under: ['loops', 'for_in'], when: takesLoopsApart, options: [
          opt('name', 'for pair in pairs', 'The tuple has one name, and the first line destructures it.'),
          opt('tuple', 'for (a, b) in pairs', 'The loop header destructures the tuple. Rust, Python, Swift.'),
        ],
      },
      {
        key: 'comprehension', label: 'List comprehensions', options: [
          opt('none', 'map and filter', 'No extra syntax.'),
          opt('for', '[x for x in items]', 'Reads like a loop inside a list. Python.'),
          opt('bar', '[x | x <- items]', 'Set notation from mathematics. Haskell, Erlang.'),
        ],
      },
      {
        key: 'forever', label: 'Infinite loops', when: (c) => c.loops !== 'functional', options: [
          opt('while_true', 'while true', 'Nothing new to learn.'),
          opt('loop', 'loop', 'Infinite on purpose, and the compiler knows. Rust.'),
        ],
      },
      {
        key: 'loopExit', label: 'Breaking out of nested loops', when: (c) => c.loops !== 'functional', options: [
          opt('plain', 'break the inner loop', 'To leave more, extract the loops into a function. C, Python.'),
          opt('labeled', 'Labeled loops', 'A break can name the loop it ends. Java, Rust, Go.'),
        ],
      },
    ],
  },
  {
    id: 'data', short: 'Data types', title: 'Data Types: Structs, Classes & Variants', sample: 'data',
    desc: 'How a program declares its own types, how their values are constructed and compared, and which fields are visible.',
    fields: [
      {
        key: 'dataModel', group: 'Declaring a type', label: 'Data model', options: [
          opt('struct_trait', 'Structs + Traits', 'Plain data, and traits for shared behaviour. Rust, Go, Swift.'),
          opt('class_oop', 'Classes + Interfaces', 'Data and methods in one place. Java, C#, Python.'),
          opt('adt', 'Types + Functions', 'Only data. Behaviour is in ordinary functions. Haskell, OCaml, Gleam.'),
        ],
      },
      {
        key: 'methodPlace', label: 'Where methods are defined', under: ['dataModel', 'struct_trait'], when: (c) => c.dataModel === 'struct_trait', options: [
          opt('apart', 'In an impl block', 'Can be added later, also in another file. Rust, Swift.'),
          opt('inside', 'In the struct', 'Everything about a type is in one place. Zig, C#.'),
        ],
      },
      {
        key: 'inheritance', label: 'Inheritance', under: ['dataModel', 'class_oop'], when: (c) => c.dataModel === 'class_oop', options: [
          opt('open', 'All classes', 'Java, Python, Ruby.'),
          opt('marked', 'Only classes marked open', 'Kotlin, and Swift across modules.'),
          opt('none', 'No inheritance', 'Classes only share interfaces.'),
        ],
      },
      {
        key: 'newWord', label: 'Object construction', under: ['dataModel', 'class_oop'], when: (c) => c.dataModel === 'class_oop', options: [
          opt('word', 'new Point(1, 2)', 'Java, C#, JavaScript.'),
          opt('method', 'Point.new(1, 2)', 'Ruby, Crystal.'),
          opt('none', 'Point(1, 2)', 'Kotlin, Python, Swift.'),
        ],
      },
      {
        key: 'productForm', label: 'Types with one variant', under: ['dataModel', 'adt'], when: (c) => c.dataModel === 'adt', options: [
          opt('variant', 'One variant', 'The only variant repeats the name of the type. Haskell, OCaml.'),
          opt('short', 'Fields after the name', 'Nothing is repeated. Scala, Kotlin records.'),
          opt('struct', 'A struct', 'Product types and sum types look different at first sight. Rust, Zig.'),
        ],
      },
      {
        key: 'traits', label: 'Ad-hoc polymorphism', under: ['dataModel', 'adt'], when: canShare, options: [
          opt('none', 'No traits', 'Every function takes one type, or takes a function as a parameter. Gleam, OCaml.'),
          opt('impl', 'trait and impl', 'A trait lists functions, and an impl implements them for one type. Values still have no methods. Haskell type classes, Elixir protocols.'),
        ],
      },
      {
        key: 'variants', group: 'Declaring a type', label: 'Sum types', when: (c) => c.dataModel !== 'adt', options: [
          opt('type', 'type', 'The variants in a row, separated by bars. F#, TypeScript.'),
          opt('enum', 'enum', 'A block with one variant per line. Rust, Swift, Scala.'),
          opt('none', 'No variants', 'A shared trait or class takes their place. Go, C, older Java.'),
        ],
      },
      {
        key: 'shapeForm', group: 'Declaring a type', label: 'What a variant can be', when: listsShapes, options: [
          opt('own', 'Only its own fields', 'An existing type is wrapped, as one of the fields. Rust, Haskell, Gleam.'),
          opt('types', 'Also an existing type', 'The type is a variant itself, and can be one in several sum types. Like a union in TypeScript or Scala.'),
        ],
      },
      {
        key: 'nothing', group: 'Declaring a type', label: 'Return type without a value', when: (c) => hasTypes(c) && c.blocks !== 'sexpr', options: [
          opt('unit', 'Unit', 'A type with one value, the result of functions that return nothing. Kotlin, Scala, F#.'),
          opt('void', 'Void, and Ok() without a value', 'A familiar name, and a success without a value has nothing to carry. Swift.'),
        ],
      },
      {
        key: 'typeAlias', group: 'Declaring a type', label: 'Type aliases and newtypes', when: (c) => hasTypes(c), options: [
          opt('alias', 'Alias', 'Shorter to write, but still the same type. Python, Gleam.'),
          opt('distinct', 'Newtype', 'A distinct type: an order number is no user number, even if both are Int. Ada, Haskell newtype.'),
          opt('both', 'Both', 'Two keywords, so everyone sees which is meant. Rust, Go, Kotlin.'),
          opt('none', 'Neither', 'Every type has one name.'),
        ],
      },
      {
        key: 'construct', group: 'Construction and fields', label: 'Construction and destructuring', options: [
          opt('order', 'Positional', 'Short, but the reader has to know the order. Haskell, Java, Python.'),
          opt('names', 'Named fields', 'Like a call with named arguments. Kotlin, Swift, Gleam.'),
          opt('braces', 'Named fields in braces', 'Looks different from a call. Rust, Go, Elixir.'),
        ],
      },
      {
        key: 'fieldNames', label: 'Omitting field names', under: ['construct'], when: usesFieldNames, options: [
          opt('always', 'Never', 'The reader always sees which value is which.'),
          opt('shapes', 'In variants', 'Rect(3, 4) reads like a message. A struct still needs its field names. Swift.'),
        ],
      },
      {
        key: 'fieldShorthand', label: 'Field shorthand', under: ['construct'], when: usesFieldNames, options: [
          opt('on', 'Name written once', 'A variable with the name of the field is enough. Rust, JavaScript.'),
          opt('off', 'Name written twice', 'Every field is followed by its value. Go, Python.'),
        ],
      },
      {
        key: 'fieldRest', label: 'Omitted fields in a pattern', under: ['construct'], when: (c) => usesFieldNames(c) && hasPatterns(c), options: [
          opt('marked', 'Marked with ..', 'Rust, Gleam.'),
          opt('free', 'Not marked', 'Elixir, JavaScript.'),
        ],
      },
      {
        key: 'fieldDefaults', group: 'Construction and fields', label: 'Default field values', options: [
          opt('on', 'In the declaration', 'Construction can omit them. Kotlin, Swift, Python, Elixir.'),
          opt('off', 'None', 'Construction names every field, so a new field shows up everywhere. Rust, Haskell, Gleam.'),
        ],
      },
      {
        key: 'update', group: 'Construction and fields', label: 'Record update syntax', when: (c) => c.mutability !== 'mutable_default', options: [
          opt('spread', 'Spread', 'A new value based on an old one. Rust, Gleam.'),
          opt('with', 'With', 'The old value comes first. C#, F#, OCaml.'),
          opt('copy', 'Copy method', 'Every type has one. Kotlin, Scala.'),
          opt('none', 'None', 'Every field is written out again.'),
        ],
      },
      {
        key: 'fieldChange', group: 'Construction and fields', label: 'Field mutability', when: (c) => c.mutability === 'immutable_default', options: [
          opt('variable', 'Follows the variable', 'A mutable variable makes everything in it mutable. Rust, Swift.'),
          opt('field', 'Marked per field', 'The type decides, wherever the value is. Kotlin, OCaml.'),
        ],
      },
      {
        key: 'copying', group: 'Construction and fields', label: 'Assignment semantics', when: (c) => canChangeFields(c) && c.memory !== 'ownership', options: [
          opt('share', 'Reference semantics', 'Both variables refer to the same value, so a mutation through one shows in the other. Java, Python, classes in Swift.'),
          opt('copy', 'Value semantics', 'The other variable gets a copy, so nobody else can mutate yours. C, Go, structs in Swift.'),
        ],
      },
      {
        key: 'equality', group: 'Comparison', label: 'Equality', when: (c) => c.dataModel !== 'adt', options: [
          opt('content', 'Structural equality', 'Two points with equal fields are equal. Rust, Go, Elixir.'),
          opt('identity', 'Reference equality', 'Two objects are different, even if all their fields are equal. Java, JavaScript.'),
        ],
      },
      {
        key: 'ordering', group: 'Comparison', label: 'Default ordering', options: [
          opt('none', 'None', 'Sorting needs a function for the sort key. Go, Kotlin, Gleam.'),
          opt('fields', 'Lexicographic, field by field', 'The first field that differs decides, and variants are ordered as declared. Haskell, Elixir, Rust with derive.'),
          opt('tuples', 'Only tuples', 'Lexicographic, good for sorting by several keys: by (-count, name). A struct has no ordering. Swift.'),
        ],
      },
      {
        key: 'visibility', group: 'Public API', label: 'Visibility', options: [
          opt('pub_keyword', 'pub', 'Private unless marked pub.'),
          opt('access_modifiers', 'public / private', 'Both sides are spelled out.'),
          opt('capitalized', 'Capitalized', 'Uppercase names are exported, Go-style.'),
          opt('underscore', '_private', 'A leading underscore marks internals.'),
        ],
      },
      {
        key: 'fieldPrivacy', group: 'Public API', label: 'Field visibility', options: [
          opt('all', 'Always public', 'Every module that knows the type knows its fields. Elixir, C, TypeScript.'),
          opt('each', 'Per field', 'Marked like functions are. Rust, Go, Java.'),
          opt('type', 'Opaque types', 'All fields or none: an opaque type hides them from other modules. Gleam, Haskell, Elm.'),
        ],
      },
    ],
  },
  {
    id: 'collections', short: 'Collections', title: 'Lists, Maps & Sets', sample: 'values',
    desc: 'Which collections are built in, and what happens when an index or key is missing.',
    fields: [
      {
        key: 'maps', label: 'Map literals', options: [
          opt('brackets', 'Square brackets', 'Like a list, with keys. Swift.'),
          opt('braces', 'Braces', 'Familiar from JSON. Python, JavaScript.'),
          opt('call', 'A function', 'No new syntax. Gleam.'),
        ],
      },
      {
        key: 'sets', label: 'Sets', options: [
          opt('builtin', 'A Set type', 'set([1, 2]) shows the intent, and membership tests are fast. Python, Swift, Rust.'),
          opt('none', 'Not built in', 'A map with unused values does the same. Go, C.'),
        ],
      },
      {
        key: 'indexing', label: 'Missing index or key', options: [
          opt('crash', 'Crash', 'items[9] out of range is a bug. get(items, 9) is the safe lookup. Rust, Go, Python.'),
          opt('optional', 'Optional value', 'items[9] always has to be checked, even where you know it exists. Gleam, Elixir.'),
        ],
      },
    ],
  },
  {
    id: 'modules', short: 'Modules', title: 'Modules & File Resolution', sample: 'project',
    desc: 'How a program is split into files, and how imports are resolved.',
    fields: [
      {
        key: 'moduleUnit', label: 'Module unit', options: [
          opt('file', 'Each file', 'The file name is the module name. Python, JavaScript.'),
          opt('directory', 'Each folder', 'Files in a folder share one namespace. Go.'),
          opt('declared', 'Declared in the file', 'The first line names the module. Haskell, Java.'),
        ],
      },
      {
        key: 'importStyle', label: 'Import style', options: [
          opt('qualified', 'Qualified names', 'The import brings in the module, and every use of a function or a constant names it. Go, Elixir.'),
          opt('named', 'Selected names', 'The import lists what is used. JavaScript, Rust.'),
          opt('open', 'Wildcard', 'Everything is in scope. Shortest to use, hardest to trace. F#, Ruby.'),
        ],
      },
      {
        key: 'resolution', label: 'Import resolution', options: [
          opt('relative', 'Relative path', 'Starts from the importing file. JavaScript, Zig.'),
          opt('root', 'From the project root', 'The same path everywhere. Go, Rust.'),
          opt('search', 'Search path', 'Looks in src, then lib, then packages. Python, C.'),
        ],
      },
      {
        key: 'cycles', label: 'Import cycles', options: [
          opt('forbid', 'Not allowed', 'Two modules cannot import each other. Go, Elm.'),
          opt('allow', 'Allowed', 'Convenient, but initialization order starts to matter.'),
        ],
      },
      {
        key: 'entryPoint', label: 'Entry point', options: [
          opt('main', 'main function', 'The top level only has declarations and constants. C, Go, Rust.'),
          opt('top', 'Top-level statements', 'They run in order, good for scripts. Python, Ruby.'),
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
          opt('arc', 'Automatic reference counting', 'Deterministic, cycles need weak references.'),
          opt('manual', 'Manual alloc / free', 'Full control, full responsibility.'),
        ],
      },
      {
        key: 'cleanup', label: 'Resource cleanup', options: [
          opt('defer', 'Defer', 'Written right after opening, runs when the function returns. Go, Zig, Swift.'),
          opt('block', 'Using block', 'Closed at the end of its block. C#, Python with, Java try.'),
          opt('scope', 'Automatic (RAII)', 'Closed when the function that opened it returns. C++, Rust.'),
          opt('manual', 'Manual', 'Nothing helps, and nothing is hidden. C.'),
        ],
      },
      {
        key: 'openFiles', label: 'Open files', when: couldOpenActors, options: [
          opt('value', 'A value', 'Functions read and write it, and it belongs to the code that opened it. Go, Python, Rust.'),
          opt('actor', 'An actor', 'It receives messages like any other actor, so many can share one file, and a failure is a reply. Close to Erlang.'),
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
        key: 'unusedResult', label: 'Unused results', under: ['errors', 'result'], when: (c) => c.errors === 'result' && c.typing !== 'dynamic', options: [
          opt('error', 'Compile error', 'Assign it to _ to ignore it on purpose. Zig, close to Rust.'),
          opt('allow', 'Ignored', 'Less to write, but failures can go unnoticed.'),
        ],
      },
    ],
  },
  {
    id: 'concurrency', short: 'Concurrency', title: 'Concurrency', sample: 'async',
    desc: 'How a program runs tasks concurrently, and how they communicate.',
    fields: [
      {
        key: 'concurrency', label: 'Concurrency model', options: [
          opt('async_await', 'async / await', 'Futures on an event loop.'),
          opt('csp_channels', 'Tasks & channels', 'spawn tasks that communicate through channels.'),
          opt('actors', 'Actors', 'Isolated state, communicating only through messages.'),
        ],
      },
      {
        key: 'awaitStyle', label: 'Await syntax', under: ['concurrency', 'async_await'], when: (c) => c.concurrency === 'async_await', options: [
          opt('prefix', 'await load()', 'JavaScript'),
          opt('postfix', 'load().await', 'Rust'),
        ],
      },
      {
        key: 'channelOps', label: 'Channel operations', under: ['concurrency', 'csp_channels'], when: (c) => c.concurrency === 'csp_channels', options: [
          opt('arrow', '<-', 'Go'),
          opt('method', 'send, recv', 'Rust, Kotlin'),
        ],
      },
      {
        key: 'actorForm', group: 'Actors', label: 'Form of an actor', when: isActors, options: [
          opt('server', 'A server', 'State plus message handlers; the receive loop is built in. This is GenServer as syntax.'),
          opt('process', 'A bare process', 'A body that receives messages in a loop. Erlang spawn.'),
        ],
      },
      {
        key: 'actorWord', label: 'Keyword', under: ['actorForm', 'server'], when: isServer, options: [
          opt('server', 'server Counter', 'The word of Erlang and Elixir, as in gen_server. It can be confused with a machine, or with an HTTP server.'),
          opt('actor', 'actor Counter', 'The word of the actor model. Akka, Pony, Swift.'),
        ],
      },
      {
        key: 'handlers', label: 'Message handlers', under: ['actorForm', 'server'], when: isServer, options: [
          opt('split', 'call and cast', 'The server declares which messages get a reply. GenServer.'),
          opt('shared', 'One kind: on', 'The server only declares a handler, and the sender decides whether to wait for the reply. Akka.'),
        ],
      },
      {
        key: 'actorState', label: 'State updates', under: ['actorForm', 'server'], when: isServer, options: [
          opt('reply', 'Together with the reply', 'reply left with (count: left). One place ends the handler, and all changes are applied at once. Akka, gen_server in Erlang.'),
          opt('next', 'Set the next state', 'The current state is immutable while a message is handled. GenServer.'),
          opt('assign', 'Assignment', 'State behaves like mutable variables. Akka, Pony, Swift.'),
        ],
      },
      {
        key: 'replyStyle', label: 'Replying to a call', under: ['actorForm', 'server'], when: (c) => isServer(c) && c.actorState !== 'reply', options: [
          opt('value', 'The return value is the reply', 'A handler replies like a function returns.'),
          opt('explicit', 'reply', 'Reply early and keep working afterwards. GenServer.reply.'),
        ],
      },
      {
        key: 'delegation', label: 'Delegated replies', under: ['actorForm', 'server'], when: canDelegate, options: [
          opt('none', 'None', 'All other messages wait until the server is done. Or it starts a task and forwards the result by hand.'),
          opt('delegate', 'delegate work(n)', 'A separate process computes the reply and sends it to the caller, while the server handles the next message. If it crashes, the server does not. GenServer.reply from a Task, in one keyword.'),
        ],
      },
      {
        key: 'laterReplies', label: 'Deferred replies', under: ['actorForm', 'server'], when: canReplyLater, options: [
          opt('none', 'None', 'A handler always replies. A caller that cannot get its reply yet has to retry, or passes its address and waits for a message.'),
          opt('from', 'on Take Item from caller', 'The handler names the caller, the server keeps it in its state, and `actors.reply(caller, item)` replies later. It returns whether the caller was still waiting. The `from` of handle_call and GenServer.reply, with types.'),
        ],
      },
      {
        key: 'startHandler', label: 'Initialization', under: ['actorForm', 'server'], when: canStart, options: [
          opt('none', 'Only the initial state', 'Nothing runs before the first message. The code that starts the server also has to send it that message.'),
          opt('on', 'on Start', 'A handler that runs once before the first message, and again after every restart. It can schedule messages to itself, load what takes a while and set the state. Nobody can send `Start`. The `handle_continue` of GenServer.'),
        ],
      },
      {
        key: 'actorAddress', group: 'Actors', label: 'Actor addresses', when: isActors, options: [
          opt('pid', 'Process ID', 'A new ID after every restart, so old IDs go stale. Erlang.'),
          opt('ref', 'Reference', 'Points to the actor, and survives restarts. Akka, Gleam.'),
          opt('name', 'Registered name', 'Looked up by name from anywhere, survives restarts. Elixir.'),
          opt('registry', 'Name in a registry', 'Registries are global, and each is its own namespace. Names are plain strings, so programs can build them. Elixir Registry.'),
        ],
      },
      {
        key: 'addressForm', label: 'Address syntax', under: ['actorAddress', 'registry'], when: (c) => isActors(c) && c.actorAddress === 'registry', options: [
          opt('call', 'users("user:1")', 'The registry maps a name to an address, so it always shows which actor is meant.'),
          opt('at', '"user:1@users"', 'One string for everything, like an email address.'),
          opt('path', '"users/user:1"', 'One string for everything, like a path.'),
        ],
      },
      {
        key: 'takenNames', label: 'Name conflicts', under: ['actorAddress', 'registry'], when: canShareNames, options: [
          opt('crash', 'Always a crash', 'A server in front of the registry has to start the actors, to avoid a race condition.'),
          opt('unless', 'unless taken', '`spawn Room(name) as rooms(name) unless taken` starts an actor if the name is free, and returns the registered address either way. The `whereis_or_start` that many write by hand in Erlang.'),
        ],
      },
      {
        key: 'nodeNames', label: 'Distributed registries', under: ['actorAddress', 'registry'], when: canShareNames, options: [
          opt('own', 'Local to each node', 'A registry belongs to one running program. To reach others, programs communicate over HTTP or a database.'),
          opt('across', 'across nodes', '`registry rooms: Room across nodes` has the same names on all nodes of a cluster, and messages are routed to the node of the actor. The `global` of Erlang, and Horde in Elixir. Here a program that joins runs as three nodes.'),
        ],
      },
      {
        key: 'protocol', group: 'Messages', label: 'Message typing', when: (c) => isActors(c) && c.typing !== 'dynamic', options: [
          opt('checked', 'Statically checked', 'Every message, address and registry has a type, and receive has to be exhaustive. Gleam, Akka Typed.'),
          opt('open', 'Unchecked', 'A wrong message is only found at runtime, when it arrives. Erlang, Elixir.'),
        ],
      },
      {
        key: 'protocols', label: 'Protocols', under: ['protocol', 'checked'], when: canPromise, options: [
          opt('none', 'None', 'An address always has the type of one server.'),
          opt('shape', 'protocol', 'A protocol lists messages. Every server that accepts them conforms, without declaring it. TypeScript interfaces, for messages.'),
        ],
      },
      {
        key: 'messageTypes', label: 'Generic messages', under: ['protocol', 'checked'], when: canTakeAny, options: [
          opt('fixed', 'None', 'Every message has the concrete types it is declared with.'),
          opt('generic', 'on Query[A](text: String) List[A]', 'The sender determines the type arguments, as with a generic function. The same server replies with users here and with orders there.'),
        ],
      },
      {
        key: 'addressKind', group: 'Messages', label: 'Downcasting an address', when: canAskKind, options: [
          opt('none', 'Not possible', 'An address of an unknown type can only be compared with addresses of a known one.'),
          opt('as', 'actors.as(who, Guest)', 'Returns the address with its type, if it is one of those. Also for an actor that has ended.'),
        ],
      },
      {
        key: 'messageSyntax', group: 'Messages', label: 'Message syntax', when: isActors, options: [
          opt('operator', 'Operators', '! sends without waiting, !? waits for the reply. Erlang, Scala.'),
          opt('method', 'Methods', 'Looks like a method call. Akka Typed, Swift.'),
          opt('function', 'Functions', 'cast and call take the address first. Elixir.'),
        ],
      },
      {
        key: 'messageWords', group: 'Messages', label: 'Keywords for messages', when: canSayMessages, options: [
          opt('none', 'Only operators', 'Short, but ! and !? have to be learned.'),
          opt('on', 'call Total() on counter', 'Reads like a sentence. The operators stay as shorthand.'),
        ],
      },
      {
        key: 'emptyMessage', group: 'Messages', label: 'Messages without arguments', when: canLeaveParens, options: [
          opt('parens', 'Total()', 'Looks like every other message.'),
          opt('bare', 'Total', 'Only its name, in the declaration and where it is sent. Parentheses are still allowed.'),
        ],
      },
      {
        key: 'messageCalls', group: 'Messages', label: 'Functions for messages', when: canCallMessages, options: [
          opt('none', 'Only operators', 'One way to send, which stands out from function calls.'),
          opt('module', 'actors.cast, actors.call', 'Take the address first, so they work in a pipeline with |>. The operators stay as shorthand. GenServer.'),
        ],
      },
      {
        key: 'askTimeout', group: 'Messages', label: 'Call timeout', when: isServer, options: [
          opt('limit', 'Five seconds', 'Each call can set its own timeout. GenServer.'),
          opt('none', 'No timeout', 'A server that never replies blocks its callers forever.'),
        ],
      },
      {
        key: 'askResult', group: 'Messages', label: 'Failed calls', when: (c) => isServer(c) && c.errors !== 'exceptions', options: [
          opt('crash', 'The caller crashes too', 'Its own supervisor handles it. GenServer.'),
          opt('value', 'The caller gets an error', 'Every call returns an error that has to be handled. Akka, Gleam.'),
        ],
      },
      {
        key: 'unknownMessage', group: 'Messages', label: 'Unhandled messages', when: (c) => isActors(c) && !checksMessages(c), options: [
          opt('crash', 'The receiver crashes', 'A bug is a bug, but any sender can cause it. GenServer.'),
          opt('skip', 'The receiver skips it', 'It is logged, and the actor keeps its state.'),
        ],
      },
      {
        key: 'lostMessage', group: 'Messages', label: 'Messages to an actor that has ended', when: isActors, options: [
          opt('drop', 'Dropped', 'The sender never knows, as on a network. Erlang, Akka.'),
          opt('crash', 'Error for the sender', 'Bugs surface early, but every send can fail.'),
        ],
      },
      {
        key: 'mailbox', group: 'Messages', label: 'Mailbox', when: isActors, options: [
          opt('unbounded', 'Unbounded', 'Sending never waits; a slow actor fills memory. Erlang.'),
          opt('bounded', 'Bounded', 'Holds 16 messages, then senders wait: backpressure.'),
        ],
      },
      {
        key: 'onCrash', group: 'Crashes', label: 'Crash handling', when: isActors, options: [
          opt('supervisor', 'Its supervisor decides', 'Supervisors are part of the language: they start actors and know which ones to restart. Erlang, Elixir.'),
          opt('restart', 'It restarts itself', 'Every actor restarts with its initial state, three times at most.'),
          opt('stop', 'It stops alone', 'The others keep running, and callers get an error.'),
          opt('escalate', 'Everything stops', 'A crash ends the program. Nothing is hidden.'),
        ],
      },
      {
        key: 'superviseStyle', label: 'Supervisor keywords', under: ['onCrash', 'supervisor'], when: (c) => isActors(c) && c.onCrash === 'supervisor', options: [
          opt('otp', 'one_for_one, transient', 'As in Erlang and Elixir'),
          opt('plain', 'one, on_crash', 'Everyday words'),
        ],
      },
      {
        key: 'monitoring', group: 'Crashes', label: 'Monitors and links', when: isActors, options: [
          opt('both', 'monitor and link', 'A monitor is notified when an actor ends. A link makes two actors end together. Erlang, Elixir.'),
          opt('monitor', 'Only monitor', 'Actors can observe each other, but never take each other down. Akka watch.'),
          opt('none', 'Neither', 'Others only notice when a call fails.'),
        ],
      },
      {
        key: 'downStyle', label: 'Down notifications', under: ['monitoring'], when: (c) => isServer(c) && isMonitored(c), options: [
          opt('message', 'As a message', 'Down is handled like any other message. Akka.'),
          opt('handler', 'In its own handler', 'down is separate from the messages of callers, like handle_info.'),
        ],
      },
      {
        key: 'tasks', group: 'Tasks', label: 'Tasks with a result', when: canHaveTasks, options: [
          opt('none', 'Only through messages', 'Code that needs the value starts a server and calls it, or receives a message.'),
          opt('module', 'tasks.async, tasks.await', 'A function runs in an actor of its own, and the actor that started it awaits the result. Elixir Task.'),
        ],
      },
      {
        key: 'sharedTables', group: 'Tasks', label: 'Shared tables', when: canHaveTasks, options: [
          opt('none', 'None', 'One server owns the values and handles one request after the other. Nothing is ever shared.'),
          opt('module', 'tables.get, tables.put', 'A table lives outside of all actors and is read concurrently. A View of it is read-only. ETS in Erlang and Elixir.'),
        ],
      },
      {
        key: 'sharing', group: 'Tasks', label: 'Passing data between tasks', when: hasTasks, options: [
          opt('copy', 'Copied', 'Every task has its own heap, garbage collected separately. Erlang.'),
          opt('share', 'Shared', 'No copying, but reference counts or the garbage collector must be thread-safe. Go, Akka.'),
          opt('move', 'Moved', 'Ownership goes to the receiver, and the sender cannot use the data afterwards. Rust, Pony.'),
        ],
      },
      {
        key: 'scheduling', group: 'Tasks', label: 'Scheduling', when: hasTasks, options: [
          opt('preempt', 'Preemptive', 'The compiler adds checks to loops and calls, so no task can hog a core. Erlang, Go.'),
          opt('cooperate', 'Cooperative', 'Tasks yield where they wait. Cheaper, but one infinite loop blocks the others. Tokio, Lua.'),
          opt('threads', 'One OS thread per task', 'No scheduler to build, but thousands of tasks get expensive. Java, C.'),
        ],
      },
      {
        key: 'programEnd', group: 'Tasks', label: 'When main returns', options: [
          opt('exit', 'The program exits', 'Tasks that still run are killed. Go, Rust, C.'),
          opt('wait', 'It waits for all tasks', 'Until no task has anything left to do. JavaScript, Java.'),
        ],
      },
    ],
  },
  {
    id: 'packages', short: 'Packages', title: 'Package Management', sample: 'project',
    desc: 'Where dependencies come from, which versions are selected, and where they are stored.',
    fields: [
      {
        key: 'manifest', label: 'Package manifest', options: [
          opt('toml', 'TOML file', 'Easy to read and edit by hand. Rust, Python.'),
          opt('json', 'JSON file', 'Easy for tools, no comments. JavaScript.'),
          opt('code', 'Build script', 'Written in the language itself. Zig, Swift.'),
          opt('none', 'In the import', 'No list: each import carries its version. Deno.'),
        ],
      },
      {
        key: 'registry', label: 'Package source', options: [
          opt('central', 'Central registry', 'Short names, one place to search and to secure.'),
          opt('git', 'Git repositories', 'No server to run. Names are repository URLs.'),
        ],
      },
      {
        key: 'versioning', label: 'Version selection', options: [
          opt('newest', 'Newest compatible', 'Picks up fixes automatically. Needs a lockfile. Cargo, npm.'),
          opt('minimal', 'Minimal version selection', 'The lowest version that works, the same on every machine. Go.'),
          opt('exact', 'Exact versions', 'Two versions of a package can coexist.'),
        ],
      },
      {
        key: 'lockfile', label: 'Lockfile', options: [
          opt('lock', 'Written automatically', 'Records exact versions and checksums.'),
          opt('none', 'No lockfile', 'One file less, builds may differ over time.'),
        ],
      },
      {
        key: 'depStore', label: 'Package storage', options: [
          opt('cache', 'Shared cache', 'One copy per machine. Cargo, Go.'),
          opt('project', 'Inside the project', 'Easy to inspect, uses more disk. npm.'),
          opt('vendor', 'Vendored in the repository', 'Builds offline, makes the repository larger.'),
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
          opt('blocks', 'test blocks', 'A keyword of its own, and a string describes what is tested. Zig, Elixir.'),
          opt('functions', 'Test functions', 'No new syntax: their name starts with test. Go, pytest.'),
          opt('none', 'Left to libraries', 'Smaller language, several competing frameworks.'),
        ],
      },
      {
        key: 'testPlace', label: 'Test location', under: ['testing'], when: (c) => c.testing !== 'none', options: [
          opt('beside', 'Next to the code', 'Private functions can be tested too. Zig, Rust.'),
          opt('file', 'In a file next to it', 'users_test stands beside users, and the code contains no tests. Go.'),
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
    desc: 'How a program is documented: where doc comments stand, what they contain, and what tools generate from them.',
    fields: [
      {
        key: 'docComments', label: 'Documentation syntax', options: [
          opt('lines', 'Doc comments', 'A line comment with one more character, above what it documents. Rust, Gleam, C#.'),
          opt('block', 'Doc blocks', 'A block comment above what it documents. JSDoc, Javadoc, KDoc.'),
          opt('attribute', 'A @doc attribute', 'A string attached to the declaration, so it is available at runtime too. Elixir.'),
          opt('none', 'Ordinary comments', 'Nothing to learn, and nothing for tools to read.'),
        ],
      },
      {
        key: 'docModule', label: 'Module documentation', when: describes, options: [
          opt('top', 'At the top of its file', 'The first thing a reader sees says what the file is for. Rust, Elixir, Go.'),
          opt('none', 'None', 'Only declarations are documented. What a module is for has to follow from its name.'),
        ],
      },
      {
        key: 'docFormat', label: 'Markup', when: describes, options: [
          opt('markdown', 'Markdown', 'Code, lists and links look right in the editor and on a page. Rust, Elixir, Swift.'),
          opt('plain', 'Plain text', 'Reads the same everywhere, without markup. Go, for a long time.'),
        ],
      },
      {
        key: 'docParams', label: 'Parameters and return values', when: describes, options: [
          opt('prose', 'In prose', 'Only what the signature does not say already. Rust, Go, Elixir.'),
          opt('tags', 'With tags', '@param and @returns, which tools can check against the signature. JSDoc, Javadoc.'),
          opt('sections', 'In sections', 'A list of arguments, and then the return value. Python, Swift.'),
        ],
      },
      {
        key: 'docExamples', label: 'Examples', when: describes, options: [
          opt('tested', 'Doctests', 'An example states its result, and the tests check it, so it cannot go stale. Rust, Elixir, Python.'),
          opt('shown', 'Only shown', 'Free to omit details, and free to be wrong. JSDoc, Javadoc.'),
        ],
      },
      {
        key: 'docMissing', label: 'Missing documentation', when: describes, options: [
          opt('allow', 'Allowed', 'People document what needs it. Go, Python.'),
          opt('warn', 'Warning', 'Nobody forgets it by accident, and nobody has to stop for it. C#, Swift linters.'),
          opt('error', 'Compile error', 'Libraries are documented completely, some of it with empty phrases.'),
        ],
      },
      {
        key: 'docOutput', label: 'Generated documentation', when: describes, options: [
          opt('site', 'In the editor and on a website', 'One command generates pages with search and links. rustdoc, ExDoc, Javadoc.'),
          opt('markdown', 'In the editor and in Markdown files', 'The pages go into the repository, or into any site generator.'),
          opt('editor', 'Only in the editor', 'It shows up on hover. There is no page to share.'),
        ],
      },
    ],
  },
  {
    id: 'formats', short: 'Formats', title: 'Serialization & Annotations', sample: 'formats',
    desc: 'How JSON and similar formats are decoded into values, and what metadata types can have.',
    fields: [
      {
        key: 'decoding', label: 'JSON decoding', options: [
          opt('types', 'Into a declared type', 'The type is the schema, and the error says where a value does not match. serde in Rust, encoding/json in Go, Codable in Swift.'),
          opt('tree', 'Into a tree of values', 'Objects, arrays and strings, which a program inspects itself. Elixir, Python, JavaScript.'),
          opt('none', 'With a package', 'No built-in serialization. Lua, C.'),
        ],
      },
      {
        key: 'missingField', label: 'Missing fields', under: ['decoding', 'types'], when: readsTypes, options: [
          opt('option', 'Default value or None', 'Old data stays readable when a type gets another field. Without a default or an Option it is an error. serde, Codable.'),
          opt('error', 'Always an error', 'The sender has to write every field, null as well.'),
        ],
      },
      {
        key: 'extraField', label: 'Unknown fields', under: ['decoding', 'types'], when: readsTypes, options: [
          opt('ignore', 'Ignored', 'The sender can add fields without breaking anybody. serde, Go, Swift.'),
          opt('error', 'An error', 'Finds misspelled names, but breaks with every new field. Dhall, Jackson.'),
        ],
      },
      {
        key: 'fieldSpelling', label: 'Field names in JSON', under: ['decoding', 'types'], when: readsTypes, options: [
          opt('same', 'Same as in the program', 'Searching for a name finds it everywhere. serde, Jackson.'),
          opt('camel', 'camelCase', 'What most web services use, whatever the language does itself.'),
          opt('snake', 'snake_case', 'What databases and many services use.'),
        ],
      },
      {
        key: 'shapeTag', label: 'Encoding of sum types', under: ['decoding', 'types'], when: readsTypes, options: [
          opt('type', 'Internally tagged', '{"type": "Card", "number": 4}. Easy to read for other languages, but no field can be called type. TypeScript, OpenAPI.'),
          opt('outer', 'Externally tagged', '{"Card": {"number": 4}}. Works for any field, but is one level deeper. serde by default.'),
        ],
      },
      {
        key: 'annotations', label: 'Annotations', when: canNote, options: [
          opt('typed', 'Typed annotations', '@json.Name("userName") before a field. An annotation is declared with its parameters, so a mistake in one does not compile. Java, C#, Kotlin.'),
          opt('none', 'None', 'A different name in JSON needs a type of its own, and a conversion function. Gleam, Elm.'),
        ],
      },
      {
        key: 'reflection', label: 'Reflection', under: ['annotations', 'typed'], when: hasNotes, options: [
          opt('build', 'Read and construct', 'Libraries can construct any type themselves, like json does. Only data: no function is called by name, and no value is mutated. Go, Java, C#.'),
          opt('read', 'Read-only', 'Libraries see fields, types and annotations, for tables and forms.'),
          opt('none', 'None', 'Annotations are for the compiler and its own library. Rust, Haskell.'),
        ],
      },
      {
        key: 'fieldValues', label: 'Field references', under: ['annotations', 'typed'], when: hasServices, options: [
          opt('none', 'Only by its name', 'A library that needs a field takes a string, and a wrong one is a runtime error.'),
          opt('typed', 'User.age', "A typed reference to the field: a `FieldOf` of the user and of a number. So a library can take a field and a value for it, and a wrong name or a mix-up does not compile. Close to key paths in Swift and to Kotlin's User::age."),
        ],
      },
    ],
  },
  {
    id: 'library', short: 'Library', title: 'Standard Library & Evolution', sample: 'async',
    desc: 'What the standard library has, how C is called, and how the language may evolve.',
    fields: [
      {
        key: 'stdlib', label: 'Standard library', options: [
          opt('large', 'With files and network', 'Batteries included: most programs need no packages. Go, Python.'),
          opt('small', 'Minimal', 'Files and network are packages, which can improve on their own. Rust, Gleam, Lua.'),
        ],
      },
      {
        key: 'stdlibNames', label: 'Library namespaces', when: (c) => c.blocks !== 'sexpr', options: [
          opt('global', 'Global functions', 'print(x), map(list, f). Short, but every name is reserved in every program. Python, PHP.'),
          opt('modules', 'In modules', 'io.print(x), lists.map(list, f). Only constructors and functions that crash are global. Elixir, Erlang.'),
        ],
      },
      {
        key: 'stdlibImport', label: 'Importing library modules', when: canImportLibrary, options: [
          opt('always', 'Always in scope', 'A small program starts with its first line, but where a name comes from is only known by heart. Elixir, Erlang.'),
          opt('import', 'Explicit imports', 'import io at the top, like any other module. The first lines of a file say whether it touches files or the network. Go, Python, Gleam.'),
        ],
      },
      {
        key: 'services', label: 'Library for services', when: runsLibrary, options: [
          opt('none', 'Left to packages', 'The library has what every program needs. Servers, databases and command-line parsers are made by others, who can be faster than the language.'),
          opt('built', 'Built in', 'An HTTP server with WebSockets, TCP, SQLite, a store, jobs, YAML, validation, cryptography, command-line parsing, logs and metrics, all made of the actors and types of the language. Erlang, Go.'),
        ],
      },
      {
        key: 'libraryCalls', label: 'Method call syntax', when: (c) => c.blocks !== 'sexpr', options: [
          opt('value', 'Also as list.length()', 'Method chaining reads from left to right, but there are two ways to write the same call. D, Nim, JavaScript.'),
          opt('function', 'Only as functions', 'length(list), or list |> length(). A dot stands before a field or after a module, and nowhere else. Elixir, Gleam, F#.'),
        ],
      },
      {
        key: 'ffi', label: 'Foreign function interface (C)', options: [
          opt('extern', 'Declared with extern', 'Then a C function is called like any other. Rust, Zig.'),
          opt('library', 'Blocks for each library', 'A block names the library, its functions and its opaque pointer types. Out parameters become part of the return value. Eciton.'),
          opt('none', 'Not possible', 'Safe and portable, but everything has to be written again.'),
        ],
      },
      {
        key: 'metaprogramming', label: 'Metaprogramming', options: [
          opt('none', 'None', 'Code does what it says. Go, Gleam.'),
          opt('macros', 'Macros', 'Programs can extend the syntax. Lisp, Rust, Elixir.'),
          opt('comptime', 'Compile-time execution', 'Ordinary code runs in the compiler, and its results are part of the program. Zig.'),
        ],
      },
      {
        key: 'evolution', label: 'Language evolution', options: [
          opt('edition', 'Editions', 'Each project names the year it was written for, and old ones keep working. Rust.'),
          opt('stable', 'Backward compatible forever', 'Whatever compiles today always will. Go, C.'),
          opt('semver', 'Major versions', 'Mistakes can be fixed, but projects have to migrate. Python, Swift.'),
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
  return sayActor(field.options.find((o) => o.value === cfg[key])?.label ?? String(cfg[key]), cfg);
}

export const cleanName = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32);
/** A color of its own, like #64906c. Without one it follows from the design. */
export const cleanColor = (v) => (/^#[0-9a-f]{6}$/i.test(v ?? '') ? v.toLowerCase() : '');
export const cleanExt = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
/** What people type to run it, like `rustc`. Without one it follows from the name. */
export const cleanCommand = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32);

/** What an option means in this design. Handing data over changes little where nothing can change. */
export const meaningOf = (key, cfg) => (key === 'sharing' && cfg.mutability === 'pure_immutable'
  ? { copy: 'Every task has its own heap, garbage collected separately. Programs cannot tell, because all data is immutable.', share: 'Every task reads the same data. That is safe, because all data is immutable.', move: 'The data moves without being copied, and is copied only if the sender still needs it. Programs cannot tell, because all data is immutable.' }[cfg.sharing]
  : sayActor(fieldOf(key).options.find((o) => o.value === cfg[key])?.desc ?? '', cfg));

/** Something worth knowing about a setting that does have an effect. */
export const remarkOn = (key, cfg) => (key === 'annotations' && hasNotes(cfg) && cfg.reflection !== 'none' && !hasServices(cfg) ? 'Reflection is only part of the specification here. The simulator has the module `reflection` together with the library for services.' : key === 'services' && hasServices(cfg) ? 'The simulator runs all of it in memory. A request to the program itself reaches its server. Other hosts cannot be reached, and it does not know SQL.' : key === 'decoding' && cfg.decoding === 'types' && !readsTypes(cfg)
  ? 'The simulator shows this with static typing, a library in modules, errors as a Result, and Option for missing values.' : key === 'sharing' && cfg.mutability === 'pure_immutable' ? 'All data is immutable here, so programs cannot tell the difference. This decides how the runtime manages memory.' : null);

/** Accepts anything, returns a complete valid config. Unknown keys and values are dropped. */
export function normalizeConfig(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {
    name: cleanName(src.name) || DEFAULT_CONFIG.name,
    ext: cleanExt(src.ext) || DEFAULT_CONFIG.ext,
    ...(cleanCommand(src.command) && { command: cleanCommand(src.command) }),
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
      return lisp ? 'No effect: in S-expressions, constructing an object looks like any call.' : null;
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
      return cfg.typing === 'dynamic' ? 'No effect on checking: dynamic typing decides at runtime.' : null;
    default:
      return null;
  }
}
