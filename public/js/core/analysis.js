import { sayActor, applies, hasCLibraries, checksMessages, hasTypes, describes } from './schema.js';
import { actorKeyword, canMonitor, hasMacros, hasRegistries, hasSupervisors, isServerLanguage, listsTypes, variantWord } from './lexer.js';

const isActors = (c) => c.concurrency === 'actors';
const hasTasks = (c) => applies('sharing', c);

// ---- languages to transpile to ---------------------------------------------
const TARGETS = {
  js: { name: 'JavaScript', tool: 'Node.js or a browser' }, go: { name: 'Go', tool: 'go build' }, rust: { name: 'Rust', tool: 'cargo build' },
  c: { name: 'C', tool: 'cc' }, erlang: { name: 'Erlang', tool: 'erlc' },
};
/** Whether the language that comes out frees memory by itself. */
const collects = (c) => c.execution === 'transpiled' && ['js', 'go', 'erlang'].includes(c.target);
const DEEP = 'Turn tail recursion into loops, and count the call depth of the rest: a stack overflow ends the whole program.';
/** What a target already has for tasks, as [choice, why]. C has nothing, so the general advice counts. */
const HOSTED = {
  js: () => ['Async functions on the event loop', 'Every function that can wait becomes async, and so do its callers.'],
  go: (c) => ({
    actors: [`A goroutine and a ${c.mailbox === 'bounded' ? 'channel with a buffer of 16' : 'unbounded queue'} for every actor`, 'Recover from a panic in the loop of the actor, so only that one ends and its monitors are notified. A goroutine cannot be killed from outside: check for a stop signal between two messages, and wherever it blocks.'],
    csp_channels: ['Goroutines and channels', 'They map one to one, so nothing has to be built.'],
    async_await: ['A goroutine for every call', 'A future is a channel that gets one value.'],
  }[c.concurrency]),
  rust: (c) => ['Tasks on Tokio', c.concurrency === 'actors' ? 'A task and an mpsc channel for every actor. A panic ends only its own task, and its JoinHandle reports it.' : 'Its channels and timers are ready to use.'],
  erlang: (c) => ['Processes of the BEAM', c.concurrency === 'actors' ? `gen_server and supervisor do most of the work.${c.mailbox === 'bounded' ? ' Mailboxes there are unbounded, so backpressure has to be built.' : ''}` : 'A process for every task, and one for every channel.'],
};
const pure = (c) => c.mutability === 'pure_immutable';

// ---- insights -------------------------------------------------------------
/** Each rule looks at the whole design and says something only when it applies. */
const RULES = [
  ['warn', (c) => c.blocks === 'indent' && c.semicolons === 'required', 'Redundant punctuation', 'Indentation already ends statements, so required semicolons add typing without adding information.', ['blocks', 'semicolons']],
  ['warn', (c) => c.memory === 'manual' && c.typing === 'dynamic', 'Manual memory without types', 'Nothing tracks ownership. Expect leaks and use-after-free that only show up at runtime.', ['memory', 'typing']],
  ['warn', (c) => c.execution === 'interpreted' && c.domain === 'systems', 'Too slow for systems work', 'A tree-walk interpreter runs 50 to 100 times slower than native code. Consider AOT compilation.', ['execution', 'domain']],
  ['warn', (c) => c.memory === 'ownership' && c.typing === 'dynamic', 'Borrow checking needs static types', 'Ownership is proven at compile time. A dynamic language has no compile-time types to prove it with.', ['memory', 'typing']],
  ['warn', (c) => c.memory === 'gc' && c.domain === 'systems', 'GC pauses in systems code', 'Kernels, drivers and audio code cannot wait for a garbage collector. Look at ownership, ARC or manual memory.', ['memory', 'domain']],
  ['warn', (c) => c.assignOp === '<-' && c.concurrency === 'csp_channels' && c.blocks !== 'sexpr', '<- has two meanings', 'It cannot be both assignment and channel send, so channels fall back to .send() and .recv().', ['assignOp', 'concurrency']],
  ['warn', (c) => c.mutability === 'pure_immutable' && c.loops === 'c_for', 'Counter loops need mutation', 'i = i + 1 is illegal here, so the samples use higher-order functions instead.', ['mutability', 'loops']],
  ['warn', (c) => c.typing === 'static' && c.typeSyntax === 'none' && c.inference !== 'full', 'Static types without annotations', 'Without annotations every signature must be inferred, which needs full global inference.', ['typeSyntax', 'inference']],
  ['warn', (c) => c.dataModel === 'adt' && c.matching === 'if_only', 'Sum types without matching', 'Algebraic data types pay off through pattern matching. With if/else only, variants are awkward to destructure.', ['dataModel', 'matching']],
  ['warn', (c) => hasTypes(c) && c.generics === 'none' && (c.nullSafety === 'option' || c.errors === 'result'), 'Wrappers without generics', 'Option and Result carry other types. Without generics the compiler has to special-case both.', ['generics', 'nullSafety']],
  ['info', (c) => c.memory === 'ownership', 'Borrow checker ahead', 'The hardest part of this design. Plan for a control-flow graph, lifetimes and very good error messages.', ['memory']],
  ['info', (c) => c.typing === 'gradual', 'Runtime checks at the boundaries', 'Values crossing from untyped to typed code need runtime checks, or the types are only documentation.', ['typing']],
  ['info', (c) => c.naming === 'kebab' && c.blocks !== 'sexpr', 'a-b is an identifier', 'With kebab-case and infix operators, subtraction needs spaces: a - b.', ['naming']],
  ['info', (c) => c.comments === 'semi' && c.semicolons === 'required' && c.blocks !== 'sexpr', 'Similar tokens', '; ends a statement and ;; starts a comment, so a doubled semicolon hides the rest of the line.', ['comments', 'semicolons']],
  ['warn', (c) => isActors(c) && c.onCrash === 'restart' && c.actorAddress === 'pid', 'Restarts leave stale IDs', 'A restarted actor gets a new process ID, and every reference to the old one fails. Use references or names.', ['onCrash', 'actorAddress']],
  ['warn', (c) => isActors(c) && c.onCrash === 'stop' && c.monitoring === 'none', 'Crashes go unnoticed', 'A crashed actor is not restarted and nobody is notified. Others find out when a call fails.', ['onCrash', 'monitoring']],
  ['info', (c) => hasSupervisors(c) && c.actorAddress === 'pid', 'IDs change with every restart', 'After a crash, the current ID has to come from the supervisor. References and names keep working.', ['onCrash', 'actorAddress']],
  ['info', (c) => hasRegistries(c) && checksMessages(c) && c.addressForm !== 'call', 'String addresses hide their registry', 'The compiler only knows the type of an address if the registry is a literal in it. users("user:1") always names it, however the name is built.', ['addressForm', 'protocol']],
  ['info', (c) => hasRegistries(c) && c.typing !== 'dynamic', 'Dangling addresses', 'The checker knows the registries, but not their entries. Whether "user:7" is registered only shows at runtime.', ['actorAddress', 'typing']],
  ['warn', (c) => isActors(c) && c.typing === 'static' && c.protocol === 'open', 'Types stop at the mailbox', 'Function calls are type-checked, messages are not. A typo in one only shows when it arrives.', ['protocol', 'typing']],
  ['good', (c) => checksMessages(c) && c.typing === 'static', 'No unhandled messages', 'A message that an actor does not accept does not compile, and every accepted one has a handler.', ['protocol', 'typing']],
  ['info', (c) => canMonitor(c) && c.onCrash === 'escalate', 'Little left to monitor', 'Any crash ends the program, so monitors only report actors that stop normally.', ['onCrash', 'monitoring']],
  ['warn', (c) => c.lockfile === 'none' && c.versioning === 'newest', 'Builds are not reproducible', 'The newest release wins and nothing records which one that was. Add a lockfile, or use minimal version selection.', ['lockfile', 'versioning']],
  ['info', (c) => isActors(c) && c.mailbox === 'unbounded', 'No backpressure', 'If messages arrive faster than they are handled, the mailbox grows until memory runs out.', ['mailbox']],
  ['info', (c) => isServerLanguage(c) && c.mailbox === 'bounded', 'Full mailboxes can deadlock', 'Two servers that send to each other while both mailboxes are full wait forever. The simulator reports it as a deadlock.', ['mailbox']],
  ['info', (c) => isActors(c) && c.actorAddress === 'ref' && c.typing === 'dynamic', 'Untyped references', 'They survive restarts, but wrong messages are only found at runtime.', ['actorAddress', 'typing']],
  ['info', (c) => c.conditional === 'ternary' && c.errors === 'result' && c.blocks !== 'sexpr', '? has two jobs', 'load()? propagates an error, and c ? a : b is a conditional expression. Here a space in front of the ? tells them apart.', ['conditional', 'errors']],
  ['info', (c) => c.execution === 'aot' && c.backend === 'own', 'A code generator is a project of its own', 'Every architecture needs instruction selection, register allocation and its own bug hunts. Go does this with a team behind it.', ['backend']],
  ['info', (c) => c.execution === 'aot' && (c.backend === 'cranelift' || c.backend === 'qbe') && c.domain === 'systems', 'Less optimization than systems code expects', 'Builds are quick, but tight loops run slower than with LLVM. Many languages keep LLVM for releases.', ['backend', 'domain']],
  ['info', (c) => c.execution === 'aot' && c.backend === 'both', 'Two backends have to agree', 'A program must behave the same in debug and release builds, so the whole test suite runs twice.', ['backend']],
  ['info', (c) => c.comprehension === 'bar' && c.assignOp === '<-' && c.blocks !== 'sexpr', '<- is also the generator arrow', 'The same arrow assigns a variable and binds the items of a comprehension.', ['comprehension', 'assignOp']],
  ['info', (c) => c.importStyle === 'open' && c.resolution === 'search', 'Names are hard to trace', 'A wildcard import adds every name of a file that could be in several places. Readers need an editor to find the definition.', ['importStyle', 'resolution']],
  ['info', (c) => c.manifest === 'code', 'Tools must run code to read it', 'The dependency list is only known after the build script ran, so tools cannot simply parse it.', ['manifest']],
  ['info', (c) => c.toolchain === 'separate' && c.formatter === 'configurable', 'Every project looks different', 'Teams pick their own tools and their own style, so each project needs some setup.', ['toolchain', 'formatter']],
  ['good', (c) => c.fnClauses === 'clauses' && c.matching === 'match' && c.typing !== 'dynamic', 'Pattern matching everywhere', 'Functions, match and message handlers destructure values with the same patterns, and the compiler checks that they are exhaustive.', ['fnClauses', 'matching']],
  ['info', (c) => c.fnClauses === 'clauses' && c.matching === 'if_only', 'Patterns only in functions', 'Values can be destructured in parameters but not in the middle of a function, so small helpers pile up.', ['fnClauses', 'matching']],
  ['info', (c) => c.shortFn === 'equals' && c.fnKeyword === c.varKeyword && c.blocks !== 'sexpr', 'Values and functions look alike', 'Only the parentheses after the name tell them apart.', ['shortFn', 'fnKeyword', 'varKeyword']],
  ['info', (c) => c.shortFn === 'arrow' && c.matching === 'match' && c.matchArrow === 'fat' && c.fnClauses === 'clauses' && c.blocks !== 'sexpr', 'Clauses read like match arms', 'The same arrow stands before the result in functions and in match.', ['shortFn', 'matchArrow']],
  ['info', (c) => c.varKeyword === 'def' && c.fnKeyword === 'def', 'def does two jobs', 'The parser needs lookahead to tell a variable from a function.', ['varKeyword', 'fnKeyword']],
  ['info', (c) => c.varKeyword === 'var' && c.mutability !== 'mutable_default', 'var that does not vary', 'Readers expect var to be reassignable. let or val says immutable more clearly.', ['varKeyword', 'mutability']],
  ['info', (c) => c.varKeyword === 'none' && c.mutability === 'mutable_default', 'Typos create variables', 'Without a binding keyword, a misspelled assignment silently declares a new variable.', ['varKeyword']],
  ['info', (c) => c.errors === 'exceptions' && c.paradigm === 'functional', 'Hidden control flow', 'Exceptions bypass function types. Functional code usually returns errors as values.', ['errors', 'paradigm']],
  ['info', (c) => c.generics === 'angle' && hasTypes(c) && c.blocks !== 'sexpr', 'Angle bracket ambiguity', 'f<a>(b) can be a generic call or two comparisons. Square brackets avoid the question.', ['generics']],
  ['info', (c) => collects(c) && c.memory !== 'gc', 'The target is garbage collected', (c) => `${TARGETS[c.target].name} always runs on a garbage collector, so programs never see ${{ manual: 'manual deallocation', ownership: 'when an owner frees memory', arc: 'reference counting' }[c.memory]}.`, ['target', 'memory']],
  ['warn', (c) => applies('target', c) && c.target === 'js' && hasTasks(c) && c.scheduling !== 'cooperate', 'JavaScript has one thread', 'Every loop needs a yield point, or it blocks the other tasks. Tasks never run in parallel.', ['target', 'scheduling']],
  ['info', (c) => applies('target', c) && c.target === 'rust' && hasTasks(c) && c.scheduling === 'preempt', 'Tokio is not preemptive', 'A task only yields where it awaits, so every loop needs a yield point of its own.', ['target', 'scheduling']],
  ['good', (c) => applies('target', c) && ['go', 'erlang'].includes(c.target) && hasTasks(c) && c.scheduling === 'preempt', 'The scheduler is already there', (c) => `${TARGETS[c.target].name} preempts tasks, also in the middle of a loop.`, ['target', 'scheduling']],
  ['info', (c) => applies('target', c) && c.target === 'go' && c.concurrency === 'actors', 'A goroutine cannot be killed from outside', 'Stopping an actor has to wait until it has handled its message.', ['target', 'concurrency']],
  ['info', (c) => applies('target', c) && ['go', 'rust'].includes(c.target) && c.concurrency === 'actors', 'A stack overflow ends everything', (c) => `A stack overflow in ${TARGETS[c.target].name} ends the whole program, and no supervisor can help. The output has to count the call depth.`, ['target', 'concurrency']],
  ['info', (c) => applies('target', c) && c.target === 'go' && c.ffi !== 'none', 'C goes through cgo', 'Such calls are slower, and cross-compiling needs a C compiler for the target.', ['target', 'ffi']],
  ['warn', (c) => applies('rebinding', c) && c.varKeyword === 'none' && c.rebinding === 'shadow' && c.unusedName === 'allow', 'Looks like assignment, but is not', 'n = 2 is a new binding. Inside an if or a loop it shadows the outer n until the end of the block, and the outer n keeps its value.', ['varKeyword', 'rebinding']],
  ['info', (c) => applies('rebinding', c) && c.varKeyword === 'none' && c.rebinding === 'shadow' && c.unusedName !== 'allow', 'Accidental shadowing', 'total = total + n inside a loop is a new binding. The compiler notices because the new one is unused, but not if the loop prints it as well.', ['rebinding', 'unusedName', 'varKeyword']],
  ['info', (c) => hasSupervisors(c) && c.programEnd === 'exit', 'A service needs main to stay', 'Everything stops when main returns, supervisors included. End main with sleep(infinity).', ['programEnd', 'onCrash']],
  ['warn', (c) => c.textUnit === 'byte' && c.domain === 'web', 'Slicing breaks characters', 'User input is full of multi-byte characters. Slicing off the first ten bytes can cut one in half.', ['textUnit', 'domain']],
  ['warn', (c) => c.cleanup === 'scope' && c.memory === 'gc', 'Two kinds of lifetimes', 'Memory is freed by the garbage collector, files are closed when their function returns. A file kept in a longer-lived value needs its own rule.', ['cleanup', 'memory']],
  ['warn', (c) => c.indexing === 'optional' && c.nullSafety === 'classic_null', 'Missing items go unnoticed', 'items[9] gives null, and nothing asks to check for it. The crash comes later, somewhere else.', ['indexing', 'nullSafety']],
  ['warn', (c) => isServerLanguage(c) && c.askTimeout === 'none', 'Callers can wait forever', 'A server that hangs blocks all of its callers, and a supervisor only acts on crashes.', ['askTimeout']],
  ['warn', (c) => isServerLanguage(c) && c.scheduling === 'cooperate', 'One busy server stops the others', 'Until its handler yields, no other server on that core runs.', ['scheduling', 'actorForm']],
  ['warn', (c) => isActors(c) && c.scheduling === 'threads', 'Actors are expensive here', 'An OS thread takes about a hundred times the memory of a lightweight one, so one actor per user is out of reach.', ['scheduling', 'concurrency']],
  ['warn', (c) => hasTasks(c) && c.sharing === 'share' && c.mutability === 'mutable_default', 'Data races', 'Two tasks can mutate the same data, and without locks the result depends on timing. Copying or moving rules that out.', ['sharing', 'mutability']],
  ['info', (c) => hasTasks(c) && c.sharing === 'share' && c.memory === 'arc', 'Reference counts have to be atomic', 'Tasks on different cores count references to the same value, and atomic operations are several times slower.', ['sharing', 'memory']],
  ['info', (c) => hasTasks(c) && c.sharing === 'copy' && pure(c), 'Copies buy independence, not safety', 'Values are immutable, so sharing would be safe too. With copies every task collects its own heap, without pausing the others.', ['sharing', 'mutability']],
  ['info', (c) => applies('unknownMessage', c) && c.unknownMessage === 'crash', 'Any sender can crash an actor', 'One wrong message is enough, and the sender is not notified.', ['unknownMessage']],
  ['info', (c) => c.ffi !== 'none' && hasTasks(c) && c.scheduling === 'preempt', 'C code is not preempted', (c) => `The compiler adds no checks to a C function, so a slow one blocks its core. ${hasCLibraries(c) ? 'Say `on other threads` for those.' : 'Run those on threads of their own.'}`, ['ffi', 'scheduling']],
  ['info', (c) => c.ffi !== 'none' && c.memory !== 'manual', 'C does not know your memory model', 'A value that C keeps a pointer to has to be kept alive by hand.', ['ffi', 'memory']],
  ['info', (c) => applies('bounds', c) && c.bounds === 'late', 'Type errors show up at the caller', 'A generic function is only checked when it is instantiated, so its author may never see the error.', ['bounds']],
  ['info', (c) => c.intOverflow === 'wrap' && c.domain !== 'systems', 'Silent overflow', 'A total that overflows turns negative, and the program continues with it.', ['intOverflow']],
  ['good', (c) => applies('unusedResult', c) && c.unusedResult === 'error' && c.cleanup !== 'manual', 'No silent failures', 'Every error has to be handled, and files are closed however a function returns.', ['unusedResult', 'cleanup']],
  ['good', (c) => c.typing === 'static' && c.nullSafety === 'option' && c.errors === 'result', 'Reliable by construction', 'Static types, Option and Result together make absent values and failures impossible to ignore.', ['typing', 'nullSafety', 'errors']],
  ['good', (c) => c.blocks === 'sexpr', 'Trivial parser', 'The reader fits on a page, and code is made of the same lists as data. That makes macros easy to add.', ['blocks']],
  ['good', (c) => c.generics === 'square' && hasTypes(c), 'LL(1)-friendly generics', 'List[T] parses with a single token of lookahead.', ['generics']],
  ['warn', (c) => applies('equality', c) && c.equality === 'identity' && c.mutability === 'pure_immutable', 'Reference equality on immutable values', 'All data is immutable here, so two values with equal fields only differ in `==`.', ['equality', 'mutability']],
  ['warn', (c) => c.floatZero === 'infinity' && c.domain === 'data' && c.typing === 'dynamic', 'NaN spreads silently', 'One division by zero turns every sum that follows into nan, and nothing shows where it started.', ['floatZero', 'domain']],
  ['info', (c) => c.dataModel !== 'adt' && c.variants === 'none' && c.matching === 'match', 'Little for match to do', 'Without variants, patterns mostly match numbers, strings and Option. Exhaustiveness checking has little to offer.', ['variants', 'matching']],
  ['info', (c) => applies('copying', c) && c.copying === 'copy' && c.memory === 'gc' && c.execution === 'interpreted', 'Every copy costs', 'Passing a large list to a function copies it, unless the runtime does copy-on-write.', ['copying', 'execution']],
  ['info', (c) => c.construct === 'order' && c.fieldDefaults === 'off', 'New fields break every construction', 'Adding a field means editing every place that constructs the type, and the positional values there have no names.', ['construct', 'fieldDefaults']],
  ['info', (c) => c.decimals === 'none' && c.domain === 'web', 'Money needs a plan', '0.1 + 0.2 is not 0.3 in Float. Without a Decimal type, prices belong in integer cents.', ['decimals', 'domain']],
  ['info', (c) => c.intSizes === 'one' && c.domain === 'systems' && c.ffi !== 'none', 'C has more integer types', 'File formats, network protocols and C functions use integers of 1, 2 and 4 bytes, and Int always has 8.', ['intSizes', 'domain']],
  ['good', (c) => applies('typeAlias', c) && ['distinct', 'both'].includes(c.typeAlias) && c.typing === 'static', 'IDs cannot be mixed up', 'An order number where a user number belongs does not compile, and newtypes have no runtime cost.', ['typeAlias', 'typing']],
  ['good', (c) => variantWord(c) && c.matching === 'match' && c.typing !== 'dynamic', 'Exhaustiveness checking', 'The compiler can point at every match that misses a new variant.', ['dataModel', 'variants', 'matching']],
  ['good', (c) => listsTypes(c) && c.matching === 'match', 'Structs as variants', 'A struct works alone and as a variant of several sum types, so nothing has to be wrapped.', ['shapeForm', 'matching']],
  ['good', (c) => isServerLanguage(c) && c.handlers === 'split' && (c.onCrash === 'restart' || c.onCrash === 'supervisor') && c.actorAddress !== 'pid', 'Services as a language feature', 'State, requests, messages and recovery look the same in every server, and callers survive a restart.', ['actorForm', 'handlers', 'onCrash']],
  ['good', (c) => hasSupervisors(c) && c.monitoring === 'both', 'Let it crash', 'Actors need no code for every failure: a supervisor restarts them, and their monitors are notified.', ['onCrash', 'monitoring']],
  ['good', (c) => hasRegistries(c) && hasSupervisors(c), 'Names outlive crashes', 'An address always resolves to the actor registered now, so callers never have to look one up again.', ['actorAddress', 'onCrash']],
  ['good', (c) => c.toolchain === 'single' && c.formatter === 'canonical' && c.testing !== 'none', 'Nothing to set up', 'Building, testing and formatting work the same in every project from the first day.', ['toolchain', 'formatter', 'testing']],
  ['good', (c) => describes(c) && c.docExamples === 'tested' && c.testing !== 'none', 'Examples stay correct', 'A doctest that no longer works fails like any other test.', ['docExamples', 'testing']],
  ['warn', (c) => describes(c) && c.docExamples === 'tested' && c.testing === 'none', 'Doctests without a test runner', 'Doctests are part of the tests, and tests are left to libraries here.', ['docExamples', 'testing']],
  ['info', (c) => describes(c) && c.docParams === 'tags' && c.typing === 'static' && c.docMissing === 'error', 'Redundant documentation', 'The signature has the names and the types already. A tag for each of them often repeats it in words.', ['docParams', 'docMissing']],
  ['info', (c) => describes(c) && c.docOutput === 'editor' && c.editor === 'grammar', 'Nowhere to read it', 'Documentation only shows up in the editor, and the editor only does highlighting.', ['docOutput', 'editor']],
  ['good', (c) => c.versioning === 'minimal' && c.lockfile === 'none', 'Reproducible without a lockfile', 'The lowest version that works stays the same until someone edits the dependency list.', ['versioning', 'lockfile']],
  ['good', (c) => c.mutability !== 'mutable_default' && c.concurrency !== 'async_await', 'No data races', 'What one task reads, another cannot change at the same time.', ['mutability', 'concurrency']],
  ['good', (c) => c.memory === 'ownership' && c.execution === 'aot' && c.domain === 'systems', 'Built for the metal', 'Native code with no garbage collector and no runtime cost for ownership.', ['memory', 'execution']],
  ['good', (c) => c.pipeOp === 'enabled' && c.paradigm === 'functional', 'Data flows left to right', 'Pipelines show function composition in the order it runs.', ['pipeOp', 'paradigm']],
  ['good', (c) => c.typing !== 'static' && c.blocks === 'indent' && c.domain === 'data', 'Good for exploring', 'Little ceremony between an idea and a result.', ['typing', 'blocks']],
];

const LEVEL_ORDER = { warn: 0, info: 1, good: 2 };

export function insights(cfg) {
  return RULES.filter(([, fits]) => fits(cfg))
    .map(([level, , title, text, fields]) => ({ level, title: sayActor(title, cfg), text: sayActor(typeof text === 'function' ? text(cfg) : text, cfg), fields }))
    .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}

// ---- scorecard ------------------------------------------------------------
const w = (key, table) => ({ key, table });
const METRICS = [
  {
    id: 'performance', label: 'Runtime Performance', base: 46, parts: [
      w('execution', { aot: 28, vm: 10, transpiled: 6, interpreted: -24 }), w('backend', { cranelift: -5, qbe: -8, own: -7 }), w('target', { go: 14, rust: 19, c: 20, erlang: -3 }), w('memory', { manual: 13, ownership: 12, arc: 2, gc: -4 }),
      w('typing', { static: 8, gradual: -2, dynamic: -12 }), w('mutability', { pure_immutable: -4 }), w('intOverflow', { big: -4, checked: -1 }), w('sharing', { copy: -2 }), w('errors', { result: 2, multi_return: 2, exceptions: -1 }),
    ],
  },
  {
    id: 'safety', label: 'Type & Memory Safety', base: 28, parts: [
      w('typing', { static: 20, gradual: 8, dynamic: -8 }), w('nullSafety', { option: 12, nullable: 10, classic_null: -12 }),
      w('memory', { ownership: 14, gc: 8, arc: 7, manual: -18 }), w('errors', { result: 9, multi_return: 1, exceptions: -2 }),
      w('mutability', { pure_immutable: 8, immutable_default: 6, mutable_default: -3 }), w('matching', { match: 4 }), w('concurrency', { actors: 3 }), w('onCrash', { supervisor: 4, restart: 3 }), w('monitoring', { both: 1, monitor: 1 }), w('protocol', { checked: 3, open: -2 }), w('lockfile', { none: -2 }),
      w('intOverflow', { checked: 2, big: 2, wrap: -2 }), w('numberMix', { explicit: 1 }), w('floatZero', { crash: 1 }), w('unusedName', { warn: 1, error: 1 }), w('typeAlias', { distinct: 1, both: 1 }), w('copying', { copy: 1 }), w('unusedResult', { error: 2, allow: -2 }), w('cleanup', { scope: 2, defer: 1, block: 1, manual: -2 }), w('indexing', { optional: 1 }), w('ffi', { extern: -1, library: -1 }),
    ],
  },
  {
    id: 'ergonomics', label: 'Developer Ergonomics', base: 52, parts: [
      w('memory', { gc: 8, arc: 5, ownership: -8, manual: -11 }), w('matching', { match: 7, if_only: -4 }), w('pipeOp', { enabled: 6 }),
      w('inference', { full: 7, local: 6, explicit: -7 }), w('generics', { none: -6 }), w('errors', { result: 5, exceptions: 3, multi_return: -4 }),
      w('nullSafety', { nullable: 5, option: 3, classic_null: -3 }), w('concurrency', { async_await: 4, csp_channels: 3 }), w('semicolons', { required: -3 }), w('execution', { interpreted: 3, aot: -2 }), w('backend', { llvm: -2, cranelift: 1, both: 2, qbe: 1 }),
      w('toolchain', { single: 4, separate: -2 }), w('editor', { lsp: 3, grammar: -4 }), w('testing', { blocks: 2, functions: 1, none: -3 }), w('unusedName', { error: -1 }), w('formatter', { canonical: 2, none: -2 }), w('actorForm', { server: 3 }), w('comprehension', { for: 2, bar: 1 }),
      w('interpolation', { none: -2, dollar: 1, hash: 1, braces: 1 }), w('callStyle', { named: 2 }), w('update', { none: -2 }), w('stdlib', { large: 2 }), w('metaprogramming', { macros: 1 }), w('fnClauses', { clauses: 2 }), w('shortFn', { none: -1 }),
    ],
  },
  {
    id: 'beginner', label: 'Beginner Friendliness', base: 56, parts: [
      w('blocks', { indent: 10, keywords: 7, braces: 2, sexpr: -14 }), w('memory', { gc: 8, arc: 4, ownership: -22, manual: -18 }),
      w('typing', { dynamic: 9, gradual: 8 }), w('errors', { exceptions: 5, multi_return: 2, result: -3 }), w('loops', { for_in: 5, c_for: -1, functional: -6 }),
      w('paradigm', { imperative: 3, functional: -6 }), w('execution', { interpreted: 5 }), w('mutability', { pure_immutable: -6 }),
      w('concurrency', { csp_channels: -2, actors: -5 }), w('semicolons', { required: -4 }), w('nullSafety', { classic_null: 2, option: -3 }),
      w('toolchain', { single: 3, separate: -3 }), w('importStyle', { qualified: 2, open: -1 }), w('comprehension', { bar: -2 }), w('rangeSyntax', { inclusive: 1 }),
      w('intOverflow', { big: 2 }), w('textUnit', { grapheme: 1, byte: -2 }), w('entryPoint', { top: 2 }), w('bounds', { late: -1 }), w('metaprogramming', { macros: -2 }), w('stdlib', { large: 1 }),
    ],
  },
  {
    id: 'complexity', label: 'Compiler Build Complexity', inverted: true, base: 10, parts: [
      w('execution', { aot: 22, vm: 14, transpiled: 8 }), w('backend', { cranelift: -3, both: 4, qbe: -6, own: 14 }), w('target', { go: -3, rust: 3, c: 6, erlang: -4 }), w('memory', { ownership: 20, gc: 8, arc: 6 }), w('typing', { gradual: 13, static: 10 }),
      w('inference', { full: 10, local: 4 }), w('generics', { angle: 8, square: 7 }), w('concurrency', { async_await: 7, csp_channels: 6, actors: 6 }),
      w('matching', { match: 5, switch: 1 }), w('dataModel', { struct_trait: 5, class_oop: 4, adt: 3 }), w('compatibility', { structural: 3 }), w('blocks', { indent: 3, sexpr: -10 }),
      w('editor', { lsp: 6 }), w('versioning', { newest: 3, exact: 1 }), w('cycles', { allow: 2 }), w('onCrash', { supervisor: 4, restart: 2 }), w('monitoring', { both: 2, monitor: 1 }), w('actorAddress', { registry: 1 }),
      w('bounds', { named: 5, late: 3 }), w('metaprogramming', { macros: 6, comptime: 8 }), w('scheduling', { preempt: 5, cooperate: 2 }), w('stdlib', { large: 3 }), w('ffi', { extern: 2, library: 4 }), w('intOverflow', { big: 2 }), w('textUnit', { grapheme: 1 }), w('evolution', { edition: 2 }), w('fnClauses', { clauses: 2 }),
    ],
  },
];
const TYPED_ONLY = new Set(['inference', 'generics', 'compatibility', 'bounds']);

export function scorecard(cfg) {
  return METRICS.map(({ id, label, inverted = false, base, parts }) => {
    const factors = parts
      .filter((p) => applies(p.key, cfg))
      .filter((p) => !(TYPED_ONLY.has(p.key) && cfg.typing === 'dynamic'))
      .map((p) => ({ key: p.key, delta: p.table[cfg[p.key]] ?? 0 }))
      .filter((f) => f.delta !== 0)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    const score = Math.max(0, Math.min(100, factors.reduce((n, f) => n + f.delta, base)));
    return { id, label, inverted, score, factors };
  });
}

// ---- cousins --------------------------------------------------------------
const WEIGHTS = {
  blocks: 3, typing: 3, memory: 3, errors: 2.5, nullSafety: 2, concurrency: 2, dataModel: 2, paradigm: 2, execution: 1.5, matching: 1.5, mutability: 1.5, fnKeyword: 1.5,
  semicolons: 1, returnStyle: 1, typeSyntax: 1, varKeyword: 1, generics: 1, visibility: 1, loops: 1, pipeOp: 1, assignOp: 1, comments: 1, domain: 1,
  returnArrow: 0.5, naming: 0.5, inference: 0.5, compatibility: 0.5,
  fnClauses: 1, shortFn: 0.5, lambda: 0.25, armGuard: 0.5, listPattern: 0.25, wholePattern: 0.25, orPattern: 0.25, joinPattern: 0.25, bytesPattern: 0.25,
  conditional: 0.5, elseIf: 0.5, matchArrow: 0.5, comprehension: 0.5, rangeSyntax: 0.5, guards: 0.25, manifest: 0.25, toolchain: 0.25,
  onCrash: 0.5, monitoring: 0.5, actorAddress: 0.5, backend: 0.5, target: 0.5,
  numberMix: 0.25, intSizes: 0.25, intRounding: 0.25, concat: 0.25, textAccess: 0.25, charType: 0.25, variants: 0.5, construct: 0.5, fieldDefaults: 0.25, equality: 0.25, ordering: 0.25, copying: 0.25, typeAlias: 0.25, fieldPrivacy: 0.25, sets: 0.25, rebinding: 0.25, unusedName: 0.25, testing: 0.25, testPlace: 0.25, docComments: 0.25, docParams: 0.25, docExamples: 0.25,
  interpolation: 0.5, callStyle: 0.5, cleanup: 0.5, metaprogramming: 0.5, intOverflow: 0.25, division: 0.25, entryPoint: 0.25, stdlib: 0.25, evolution: 0.25, scheduling: 0.25, sharing: 0.25, bounds: 0.25,
};

/** Real languages in the wizard's own vocabulary. `a/b` means either fits; missing means not comparable. */
const REAL = {
  Rust: 'blocks:braces typing:static memory:ownership errors:result nullSafety:option concurrency:async_await/csp_channels dataModel:struct_trait/adt paradigm:multi execution:aot matching:match mutability:immutable_default fnKeyword:fn semicolons:required returnStyle:implicit typeSyntax:colon_suffix varKeyword:let generics:angle visibility:pub_keyword loops:for_in pipeOp:disabled assignOp:= comments:slash domain:systems returnArrow:arrow naming:snake inference:local compatibility:nominal',
  Go: 'blocks:braces typing:static memory:gc errors:multi_return nullSafety:classic_null concurrency:csp_channels dataModel:struct_trait paradigm:imperative execution:aot matching:switch mutability:mutable_default fnKeyword:func semicolons:optional returnStyle:explicit typeSyntax:prefix varKeyword:none/var generics:square visibility:capitalized loops:c_for pipeOp:disabled assignOp::= comments:slash domain:web/systems returnArrow:space naming:camel inference:local compatibility:structural',
  Python: 'blocks:indent typing:dynamic/gradual memory:gc/arc errors:exceptions nullSafety:classic_null concurrency:async_await dataModel:class_oop paradigm:multi execution:interpreted/vm matching:if_only/match mutability:mutable_default fnKeyword:def semicolons:optional returnStyle:explicit typeSyntax:colon_suffix varKeyword:none generics:square visibility:underscore loops:for_in pipeOp:disabled assignOp:= comments:hash domain:data/general returnArrow:arrow naming:snake inference:local compatibility:structural',
  JavaScript: 'blocks:braces typing:dynamic memory:gc errors:exceptions nullSafety:classic_null/nullable concurrency:async_await dataModel:class_oop paradigm:multi execution:vm/interpreted matching:switch mutability:mutable_default fnKeyword:function semicolons:optional returnStyle:explicit typeSyntax:none varKeyword:let/var generics:none loops:c_for/for_in pipeOp:disabled assignOp:= comments:slash domain:web naming:camel',
  TypeScript: 'blocks:braces typing:static/gradual memory:gc errors:exceptions nullSafety:nullable concurrency:async_await dataModel:class_oop paradigm:multi/oop execution:transpiled matching:switch mutability:mutable_default fnKeyword:function semicolons:optional/required returnStyle:explicit typeSyntax:colon_suffix varKeyword:let/var generics:angle visibility:access_modifiers loops:c_for/for_in pipeOp:disabled assignOp:= comments:slash domain:web returnArrow:colon naming:camel inference:local compatibility:structural',
  Java: 'blocks:braces typing:static memory:gc errors:exceptions nullSafety:classic_null concurrency:csp_channels dataModel:class_oop paradigm:oop execution:vm matching:switch mutability:mutable_default semicolons:required returnStyle:explicit typeSyntax:prefix varKeyword:var generics:angle visibility:access_modifiers loops:c_for/for_in pipeOp:disabled assignOp:= comments:slash domain:general/web naming:camel inference:local/explicit compatibility:nominal',
  'C#': 'blocks:braces typing:static memory:gc errors:exceptions nullSafety:nullable concurrency:async_await dataModel:class_oop paradigm:oop execution:vm matching:switch/match mutability:mutable_default semicolons:required returnStyle:explicit typeSyntax:prefix varKeyword:var generics:angle visibility:access_modifiers loops:c_for/for_in pipeOp:disabled assignOp:= comments:slash domain:general/web naming:camel inference:local compatibility:nominal',
  Kotlin: 'blocks:braces typing:static memory:gc errors:exceptions nullSafety:nullable concurrency:async_await/csp_channels dataModel:class_oop paradigm:multi/oop execution:vm matching:match mutability:immutable_default semicolons:optional returnStyle:explicit typeSyntax:colon_suffix varKeyword:val generics:angle visibility:access_modifiers loops:for_in pipeOp:disabled assignOp:= comments:slash domain:web/general returnArrow:colon naming:camel inference:local compatibility:nominal',
  Swift: 'blocks:braces typing:static memory:arc errors:exceptions nullSafety:nullable concurrency:async_await/actors dataModel:struct_trait/class_oop paradigm:multi execution:aot matching:switch/match mutability:immutable_default fnKeyword:func semicolons:optional returnStyle:explicit typeSyntax:colon_suffix varKeyword:let generics:angle visibility:access_modifiers loops:for_in pipeOp:disabled assignOp:= comments:slash domain:web/general returnArrow:arrow naming:camel inference:local compatibility:nominal',
  Haskell: 'blocks:indent typing:static memory:gc errors:result nullSafety:option concurrency:csp_channels dataModel:adt paradigm:functional execution:aot matching:match mutability:pure_immutable semicolons:optional returnStyle:implicit varKeyword:none/let loops:functional pipeOp:enabled assignOp:= comments:dash domain:general naming:camel inference:full compatibility:nominal',
  OCaml: 'blocks:keywords typing:static memory:gc errors:result/exceptions nullSafety:option dataModel:adt paradigm:functional execution:aot matching:match mutability:immutable_default semicolons:optional returnStyle:implicit typeSyntax:colon_suffix varKeyword:let loops:functional pipeOp:enabled assignOp:<-/:= domain:general returnArrow:colon naming:snake inference:full compatibility:nominal/structural',
  'F#': 'blocks:indent typing:static memory:gc errors:result nullSafety:option concurrency:async_await/actors dataModel:adt paradigm:functional execution:vm matching:match mutability:immutable_default semicolons:optional returnStyle:implicit typeSyntax:colon_suffix varKeyword:let generics:angle loops:functional/for_in pipeOp:enabled assignOp:<-/= comments:slash domain:data/general returnArrow:colon naming:camel inference:full compatibility:nominal',
  Elixir: 'blocks:keywords typing:dynamic memory:gc errors:result nullSafety:classic_null concurrency:actors dataModel:struct_trait paradigm:functional execution:vm matching:match mutability:pure_immutable fnKeyword:def semicolons:optional returnStyle:implicit typeSyntax:none varKeyword:none loops:functional pipeOp:enabled assignOp:= comments:hash domain:web naming:snake',
  Erlang: 'typing:dynamic memory:gc errors:result concurrency:actors paradigm:functional execution:vm matching:match mutability:pure_immutable returnStyle:implicit typeSyntax:none varKeyword:none loops:functional pipeOp:disabled assignOp:= domain:web naming:snake',
  Ruby: 'blocks:keywords typing:dynamic memory:gc errors:exceptions nullSafety:classic_null concurrency:csp_channels dataModel:class_oop paradigm:oop execution:vm/interpreted matching:switch mutability:mutable_default fnKeyword:def semicolons:optional returnStyle:implicit typeSyntax:none varKeyword:none loops:functional/for_in pipeOp:disabled assignOp:= comments:hash domain:web naming:snake',
  Lua: 'blocks:keywords typing:dynamic memory:gc errors:multi_return nullSafety:classic_null paradigm:multi/imperative execution:vm/interpreted matching:if_only mutability:mutable_default fnKeyword:function semicolons:optional returnStyle:explicit typeSyntax:none varKeyword:none loops:c_for/for_in pipeOp:disabled assignOp:= comments:dash domain:general naming:snake/camel',
  Clojure: 'blocks:sexpr typing:dynamic memory:gc errors:exceptions nullSafety:classic_null concurrency:csp_channels dataModel:struct_trait paradigm:functional execution:vm matching:if_only/switch mutability:pure_immutable/immutable_default fnKeyword:defn returnStyle:implicit typeSyntax:none varKeyword:def/let loops:functional pipeOp:enabled comments:semi domain:web/general naming:kebab',
  Racket: 'blocks:sexpr typing:dynamic/gradual memory:gc errors:exceptions nullSafety:classic_null concurrency:csp_channels dataModel:struct_trait/adt paradigm:functional execution:vm matching:match mutability:immutable_default returnStyle:implicit typeSyntax:none varKeyword:let/def loops:functional/for_in pipeOp:disabled comments:semi domain:general naming:kebab',
  'Common Lisp': 'blocks:sexpr typing:dynamic/gradual memory:gc errors:exceptions nullSafety:classic_null dataModel:class_oop paradigm:multi execution:aot matching:switch mutability:mutable_default returnStyle:implicit varKeyword:let/def loops:for_in/c_for pipeOp:disabled comments:semi domain:general naming:kebab',
  C: 'blocks:braces typing:static memory:manual errors:multi_return nullSafety:classic_null paradigm:imperative execution:aot matching:switch mutability:mutable_default semicolons:required returnStyle:explicit typeSyntax:prefix generics:none loops:c_for pipeOp:disabled assignOp:= comments:slash domain:systems naming:snake inference:explicit compatibility:nominal',
  'C++': 'blocks:braces typing:static memory:manual errors:exceptions nullSafety:classic_null/option concurrency:async_await dataModel:class_oop paradigm:multi/oop execution:aot matching:switch mutability:mutable_default semicolons:required returnStyle:explicit typeSyntax:prefix generics:angle visibility:access_modifiers loops:c_for/for_in pipeOp:disabled assignOp:= comments:slash domain:systems naming:snake/camel inference:local/explicit compatibility:nominal',
  Zig: 'blocks:braces typing:static memory:manual errors:result nullSafety:nullable dataModel:struct_trait paradigm:imperative execution:aot matching:switch/match mutability:immutable_default fnKeyword:fn semicolons:required returnStyle:explicit typeSyntax:colon_suffix visibility:pub_keyword loops:for_in pipeOp:disabled assignOp:= comments:slash domain:systems returnArrow:space naming:camel inference:local compatibility:nominal',
  Nim: 'blocks:indent typing:static memory:arc/gc errors:exceptions nullSafety:classic_null/option concurrency:async_await dataModel:class_oop/struct_trait paradigm:multi/imperative execution:aot/transpiled matching:switch mutability:immutable_default semicolons:optional returnStyle:implicit typeSyntax:colon_suffix varKeyword:let/var generics:square loops:for_in pipeOp:disabled assignOp:= comments:hash domain:systems/general returnArrow:colon naming:camel inference:local compatibility:nominal',
  Scala: 'blocks:braces/indent typing:static memory:gc errors:exceptions/result nullSafety:option concurrency:actors/async_await dataModel:class_oop/adt paradigm:multi/functional execution:vm matching:match mutability:immutable_default fnKeyword:def semicolons:optional returnStyle:implicit typeSyntax:colon_suffix varKeyword:val generics:square visibility:access_modifiers loops:for_in/functional pipeOp:disabled assignOp:= comments:slash domain:web/data returnArrow:colon naming:camel inference:local compatibility:nominal',
  Julia: 'blocks:keywords typing:dynamic/gradual memory:gc errors:exceptions nullSafety:classic_null concurrency:csp_channels dataModel:struct_trait paradigm:multi/functional execution:vm matching:if_only mutability:mutable_default fnKeyword:function semicolons:optional returnStyle:implicit typeSyntax:colon_suffix varKeyword:none loops:for_in pipeOp:enabled assignOp:= comments:hash domain:data naming:snake',
  R: 'blocks:braces typing:dynamic memory:gc errors:exceptions nullSafety:classic_null paradigm:functional/multi execution:interpreted matching:switch mutability:mutable_default fnKeyword:function semicolons:optional returnStyle:implicit typeSyntax:none varKeyword:none loops:for_in/functional pipeOp:enabled assignOp:<- comments:hash domain:data naming:snake',
  Gleam: 'blocks:braces typing:static memory:gc errors:result nullSafety:option concurrency:actors dataModel:adt paradigm:functional execution:transpiled/vm matching:match mutability:pure_immutable fnKeyword:fn semicolons:optional returnStyle:implicit typeSyntax:colon_suffix varKeyword:let generics:angle visibility:pub_keyword loops:functional pipeOp:enabled assignOp:= comments:slash domain:web returnArrow:arrow naming:snake inference:full compatibility:nominal',
};
/** Smaller habits, kept apart so the lines above stay comparable. */
const HABITS = {
  Rust: 'fnClauses:one shortFn:none armGuard:if backend:llvm/both elseIf:else_if conditional:if_expr matchArrow:fat comprehension:none rangeSyntax:exclusive guards:none manifest:toml toolchain:single lambda:bars',
  Go: 'fnClauses:one shortFn:none backend:own elseIf:else_if comprehension:none guards:none toolchain:single lambda:named',
  Python: 'fnClauses:one shortFn:block armGuard:if elseIf:elif conditional:postfix matchArrow:colon comprehension:for rangeSyntax:call guards:none manifest:toml toolchain:separate',
  JavaScript: 'fnClauses:one shortFn:none elseIf:else_if conditional:ternary comprehension:none guards:none manifest:json toolchain:separate lambda:fat',
  TypeScript: 'fnClauses:one shortFn:none elseIf:else_if conditional:ternary comprehension:none guards:none manifest:json toolchain:separate lambda:fat target:js',
  Java: 'fnClauses:one shortFn:none armGuard:when elseIf:else_if conditional:ternary matchArrow:thin comprehension:none guards:none toolchain:separate lambda:thin',
  'C#': 'fnClauses:one shortFn:arrow armGuard:when orPattern:or elseIf:else_if conditional:ternary matchArrow:fat comprehension:none rangeSyntax:exclusive guards:none toolchain:single lambda:fat',
  Kotlin: 'fnClauses:one shortFn:equals armGuard:if elseIf:else_if conditional:if_expr matchArrow:thin comprehension:none rangeSyntax:inclusive guards:none manifest:code toolchain:separate lambda:thin',
  Swift: 'fnClauses:one shortFn:none backend:llvm elseIf:else_if conditional:ternary/if_expr matchArrow:colon comprehension:none rangeSyntax:exclusive/inclusive guards:guard manifest:code toolchain:single',
  Haskell: 'fnClauses:clauses shortFn:equals backend:own/llvm elseIf:else_if conditional:if_expr matchArrow:thin comprehension:bar rangeSyntax:inclusive toolchain:separate lambda:thin',
  OCaml: 'fnClauses:one shortFn:equals armGuard:when backend:own elseIf:else_if conditional:if_expr matchArrow:thin comprehension:none guards:none toolchain:separate lambda:thin',
  'F#': 'fnClauses:one shortFn:equals armGuard:when elseIf:elif conditional:if_expr matchArrow:thin comprehension:for rangeSyntax:inclusive guards:none toolchain:single lambda:thin',
  Elixir: 'fnClauses:clauses shortFn:block armGuard:when listPattern:bar wholePattern:equals orPattern:none joinPattern:join bytesPattern:typed conditional:if_expr matchArrow:thin comprehension:for rangeSyntax:inclusive guards:unless manifest:code toolchain:single onCrash:supervisor monitoring:both actorAddress:pid/name/registry lambda:named/thin',
  Erlang: 'fnClauses:clauses armGuard:when listPattern:bar wholePattern:equals orPattern:none joinPattern:join bytesPattern:typed matchArrow:thin comprehension:bar guards:none manifest:code toolchain:separate onCrash:supervisor monitoring:both actorAddress:pid/name lambda:named',
  Ruby: 'fnClauses:one shortFn:equals armGuard:if elseIf:elsif conditional:ternary/if_expr comprehension:none rangeSyntax:inclusive guards:unless manifest:code toolchain:separate lambda:bars',
  Lua: 'fnClauses:one shortFn:none comprehension:none guards:none toolchain:separate lambda:named',
  Clojure: 'fnClauses:one conditional:if_expr comprehension:for rangeSyntax:call manifest:code toolchain:separate',
  Racket: 'fnClauses:one conditional:if_expr comprehension:for rangeSyntax:call guards:unless manifest:code toolchain:single',
  'Common Lisp': 'fnClauses:one conditional:if_expr comprehension:none guards:unless manifest:code toolchain:separate',
  C: 'fnClauses:one shortFn:none backend:llvm/own elseIf:else_if conditional:ternary comprehension:none guards:none toolchain:separate',
  'C++': 'fnClauses:one shortFn:none backend:llvm/own elseIf:else_if conditional:ternary comprehension:none guards:none toolchain:separate',
  Zig: 'fnClauses:one shortFn:none backend:llvm/own elseIf:else_if conditional:if_expr matchArrow:fat comprehension:none rangeSyntax:exclusive guards:none manifest:code toolchain:single',
  Nim: 'fnClauses:one shortFn:equals elseIf:elif conditional:if_expr comprehension:none rangeSyntax:inclusive/exclusive guards:none toolchain:separate lambda:fat target:c',
  Scala: 'fnClauses:one shortFn:equals armGuard:if elseIf:else_if conditional:if_expr matchArrow:fat comprehension:for guards:none manifest:code toolchain:separate monitoring:monitor actorAddress:ref lambda:fat',
  Julia: 'shortFn:equals conditional:ternary/if_expr comprehension:for rangeSyntax:inclusive guards:none manifest:toml toolchain:single lambda:thin',
  R: 'fnClauses:one shortFn:none elseIf:else_if conditional:if_expr comprehension:none rangeSyntax:inclusive guards:none toolchain:separate lambda:named',
  Gleam: 'fnClauses:one shortFn:none armGuard:if listPattern:spread wholePattern:as joinPattern:join bytesPattern:typed matchArrow:thin comprehension:none manifest:toml toolchain:single onCrash:supervisor monitoring:both actorAddress:ref lambda:named target:erlang/js',
};
/** Numbers, text, clean-up and everything around the language. */
const EDGES = {
  Rust: 'interpolation:braces callStyle:positional cleanup:scope metaprogramming:macros intOverflow:checked/wrap division:int entryPoint:main stdlib:small evolution:edition scheduling:cooperate/threads sharing:move/share bounds:named',
  Go: 'interpolation:none callStyle:positional cleanup:defer metaprogramming:none intOverflow:wrap division:int entryPoint:main stdlib:large evolution:stable scheduling:preempt sharing:share bounds:named',
  Python: 'interpolation:braces callStyle:named cleanup:block metaprogramming:none intOverflow:big division:float entryPoint:top stdlib:large evolution:semver',
  JavaScript: 'interpolation:dollar callStyle:positional metaprogramming:none division:float entryPoint:top stdlib:small evolution:stable',
  TypeScript: 'interpolation:dollar callStyle:positional cleanup:block metaprogramming:none division:float entryPoint:top stdlib:small evolution:semver bounds:named',
  Java: 'interpolation:none callStyle:positional cleanup:block metaprogramming:none intOverflow:wrap division:int entryPoint:main stdlib:large evolution:stable scheduling:threads/preempt sharing:share bounds:named',
  'C#': 'interpolation:braces callStyle:named cleanup:block metaprogramming:none intOverflow:wrap division:int entryPoint:main/top stdlib:large evolution:stable bounds:named',
  Kotlin: 'interpolation:dollar callStyle:named cleanup:block metaprogramming:none intOverflow:wrap division:int entryPoint:main stdlib:large evolution:semver bounds:named',
  Swift: 'interpolation:none callStyle:named cleanup:defer metaprogramming:macros intOverflow:checked division:int entryPoint:top/main stdlib:small evolution:edition sharing:copy bounds:named',
  Haskell: 'interpolation:none callStyle:positional metaprogramming:macros intOverflow:big division:float entryPoint:main stdlib:small evolution:edition scheduling:preempt sharing:share bounds:named',
  OCaml: 'interpolation:none callStyle:named metaprogramming:none intOverflow:wrap division:int entryPoint:top stdlib:small bounds:none',
  'F#': 'interpolation:braces callStyle:positional cleanup:scope metaprogramming:none intOverflow:wrap division:int entryPoint:top/main stdlib:large bounds:named',
  Elixir: 'interpolation:hash callStyle:positional metaprogramming:macros intOverflow:big division:float entryPoint:top stdlib:large evolution:semver scheduling:preempt sharing:copy',
  Erlang: 'interpolation:none callStyle:positional metaprogramming:none intOverflow:big division:float entryPoint:main stdlib:large evolution:stable scheduling:preempt sharing:copy',
  Ruby: 'interpolation:hash callStyle:named cleanup:block metaprogramming:none intOverflow:big division:int entryPoint:top stdlib:large scheduling:preempt sharing:share',
  Lua: 'interpolation:none callStyle:positional metaprogramming:none intOverflow:wrap division:float entryPoint:top stdlib:small',
  Clojure: 'interpolation:none callStyle:positional cleanup:block metaprogramming:macros intOverflow:checked division:float entryPoint:top stdlib:small evolution:stable sharing:share',
  Racket: 'interpolation:none callStyle:named metaprogramming:macros intOverflow:big division:float entryPoint:top stdlib:large',
  'Common Lisp': 'interpolation:none callStyle:named metaprogramming:macros intOverflow:big division:float entryPoint:top stdlib:small evolution:stable',
  C: 'interpolation:none callStyle:positional cleanup:manual intOverflow:wrap division:int entryPoint:main stdlib:small evolution:stable',
  'C++': 'interpolation:none callStyle:positional cleanup:scope metaprogramming:comptime intOverflow:wrap division:int entryPoint:main stdlib:small evolution:stable bounds:late/named',
  Zig: 'interpolation:none callStyle:positional cleanup:defer metaprogramming:comptime intOverflow:checked division:int entryPoint:main stdlib:large bounds:late',
  Nim: 'interpolation:none callStyle:named cleanup:defer/scope metaprogramming:macros intOverflow:checked division:float entryPoint:top stdlib:large bounds:late/named',
  Scala: 'interpolation:dollar callStyle:named metaprogramming:macros intOverflow:wrap division:int entryPoint:main stdlib:small sharing:share bounds:named',
  Julia: 'interpolation:dollar callStyle:named metaprogramming:macros intOverflow:wrap division:float entryPoint:top stdlib:large evolution:semver scheduling:cooperate sharing:share',
  R: 'interpolation:none callStyle:named metaprogramming:none division:float entryPoint:top stdlib:large',
  Gleam: 'interpolation:none callStyle:named metaprogramming:none intOverflow:big division:int entryPoint:main stdlib:small evolution:semver scheduling:preempt sharing:copy bounds:none',
};
/** Numbers, text, data, names and tests. */
const DATA = {
  Erlang: 'rebinding:forbid unusedName:warn',
  Rust: 'numberMix:explicit intSizes:sized intRounding:zero concat:plus textAccess:functions charType:char variants:enum construct:braces fieldDefaults:off equality:content ordering:fields typeAlias:both fieldPrivacy:each sets:builtin rebinding:shadow unusedName:warn testing:functions testPlace:beside/folder docComments:lines docParams:prose docExamples:tested',
  Go: 'numberMix:explicit intSizes:sized intRounding:zero concat:plus textAccess:direct variants:none construct:braces/order fieldDefaults:off equality:content ordering:none copying:copy typeAlias:both fieldPrivacy:each sets:none rebinding:shadow unusedName:error testing:functions testPlace:file docComments:none',
  Python: 'numberMix:auto intSizes:one intRounding:down concat:plus textAccess:direct charType:text variants:none construct:order/names fieldDefaults:on equality:identity/content ordering:none copying:share typeAlias:both fieldPrivacy:all sets:builtin unusedName:allow testing:functions testPlace:folder docParams:sections docExamples:tested',
  JavaScript: 'intSizes:one intRounding:zero concat:plus textAccess:direct charType:text variants:none construct:order/braces fieldDefaults:on equality:identity ordering:none copying:share fieldPrivacy:each sets:builtin unusedName:allow docComments:block docParams:tags docExamples:shown',
  TypeScript: 'intSizes:one intRounding:zero concat:plus textAccess:direct charType:text variants:type construct:order/braces fieldDefaults:on equality:identity ordering:none copying:share typeAlias:alias fieldPrivacy:each sets:builtin unusedName:allow docComments:block docParams:tags docExamples:shown',
  Java: 'numberMix:auto intSizes:sized intRounding:zero concat:plus textAccess:functions charType:char variants:none/type construct:order fieldDefaults:on equality:identity ordering:none copying:share typeAlias:none fieldPrivacy:each sets:builtin rebinding:forbid unusedName:allow testing:none docComments:block docParams:tags docExamples:shown',
  'C#': 'numberMix:auto intSizes:sized intRounding:zero concat:plus textAccess:direct charType:char variants:none construct:order/braces fieldDefaults:on equality:identity ordering:none copying:share typeAlias:alias fieldPrivacy:each sets:builtin rebinding:forbid unusedName:warn testing:none docComments:lines docParams:tags docExamples:shown',
  Kotlin: 'numberMix:auto intSizes:sized intRounding:zero concat:plus textAccess:direct charType:char variants:none construct:order/names fieldDefaults:on equality:content/identity ordering:none copying:share typeAlias:both fieldPrivacy:each sets:builtin unusedName:warn testing:none docComments:block docParams:tags docExamples:shown',
  Swift: 'numberMix:explicit intSizes:sized intRounding:zero concat:plus textAccess:direct charType:char variants:enum construct:names fieldDefaults:on equality:content ordering:none copying:copy typeAlias:alias fieldPrivacy:each sets:builtin unusedName:warn testing:functions testPlace:folder docComments:lines docParams:sections docExamples:shown',
  Haskell: 'numberMix:explicit intSizes:sized intRounding:down concat:double textAccess:direct charType:char construct:order/braces fieldDefaults:off ordering:fields typeAlias:both fieldPrivacy:type sets:builtin rebinding:shadow testing:none docComments:lines docParams:prose docExamples:shown',
  OCaml: 'numberMix:explicit intRounding:zero charType:char construct:order/braces fieldDefaults:off ordering:fields copying:share typeAlias:both fieldPrivacy:type sets:builtin rebinding:shadow unusedName:warn testing:none docComments:block docParams:prose docExamples:shown',
  'F#': 'numberMix:explicit intSizes:sized intRounding:zero concat:plus textAccess:direct charType:char construct:order/braces fieldDefaults:off ordering:fields copying:share typeAlias:both fieldPrivacy:type sets:builtin rebinding:shadow testing:none docComments:lines docParams:tags docExamples:shown',
  Elixir: 'numberMix:auto intSizes:one intRounding:zero concat:angle textAccess:functions charType:text variants:none construct:braces fieldDefaults:on equality:content ordering:fields fieldPrivacy:all sets:builtin rebinding:shadow unusedName:warn testing:blocks testPlace:folder docComments:attribute docParams:prose docExamples:tested',
  Ruby: 'numberMix:auto intSizes:one intRounding:down concat:plus textAccess:direct charType:text variants:none construct:order/names fieldDefaults:on equality:identity ordering:none copying:share fieldPrivacy:each sets:builtin',
  Scala: 'numberMix:auto intSizes:sized intRounding:zero concat:plus/double textAccess:direct charType:char variants:enum/none construct:order/names fieldDefaults:on equality:content/identity ordering:none copying:share typeAlias:both fieldPrivacy:each sets:builtin docComments:block docParams:tags docExamples:shown',
  C: 'numberMix:auto intSizes:sized intRounding:zero textAccess:direct variants:none construct:braces/order fieldDefaults:off copying:copy typeAlias:alias fieldPrivacy:all sets:none rebinding:shadow testing:none',
  'C++': 'numberMix:auto intSizes:sized intRounding:zero concat:plus textAccess:direct variants:none construct:order/braces fieldDefaults:on equality:content ordering:none copying:copy typeAlias:alias fieldPrivacy:each sets:builtin rebinding:shadow testing:none',
  Zig: 'numberMix:explicit intSizes:sized concat:double textAccess:direct variants:enum/none construct:braces fieldDefaults:on ordering:none copying:copy typeAlias:alias fieldPrivacy:all rebinding:forbid unusedName:error testing:blocks testPlace:beside docComments:lines docParams:prose docExamples:shown',
  Gleam: 'numberMix:explicit intSizes:one intRounding:zero concat:angle textAccess:functions charType:text construct:order/names fieldDefaults:off ordering:none typeAlias:alias fieldPrivacy:type sets:builtin rebinding:shadow unusedName:warn testing:functions testPlace:folder docComments:lines docParams:prose docExamples:shown',
};
const COUSINS = Object.entries(REAL).map(([name, text]) => ({
  name,
  traits: Object.fromEntries(`${text} ${HABITS[name]} ${EDGES[name]} ${DATA[name] ?? ''}`.trim().split(' ').map((pair) => { const i = pair.indexOf(':'); return [pair.slice(0, i), pair.slice(i + 1).split('/')]; })),
}));

/** The most similar real languages, best first, with a 0–100 similarity. */
export function cousins(cfg, limit = 4) {
  const total = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);
  return COUSINS.map(({ name, traits }) => {
    let matched = 0, seen = 0;
    for (const [key, values] of Object.entries(traits)) {
      if (!applies(key, cfg)) continue;
      seen += WEIGHTS[key];
      if (values.includes(cfg[key])) matched += WEIGHTS[key];
    }
    // Traits that do not map to the wizard count for half, so sparse entries do not win by default.
    return { name, similarity: Math.round((100 * matched) / (seen + (total - seen) * 0.5)) };
  }).sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}

// ---- pipeline -------------------------------------------------------------
/** The stages source code goes through, given the execution, typing and memory model. */
export function pipelineStages(cfg) {
  const lisp = cfg.blocks === 'sexpr';
  const stage = (name, detail) => ({ name, detail });
  const stages = [
    stage('Lexer', cfg.blocks === 'indent' ? 'Tokens + indentation' : 'Source to tokens'),
    lisp ? stage('Reader', 'Tokens to lists') : stage('Parser', 'Tokens to AST'),
  ];
  if (hasMacros(cfg)) stages.push(stage('Macro expander', lisp ? 'Lists to lists' : 'Trees to trees'));
  stages.push(stage('Import resolver', cfg.cycles === 'forbid' ? 'Files to one program, no cycles' : 'Files to one program'));
  if (cfg.typing === 'static') stages.push(stage('Type checker', { full: 'Global inference', local: 'Local inference', explicit: 'Annotations only' }[cfg.inference]));
  else if (cfg.typing === 'gradual') stages.push(stage('Gradual checker', 'Checks typed boundaries'));
  else stages.push(stage('Resolver', 'Names and scopes'));
  if (cfg.metaprogramming === 'comptime') stages.push(stage('Compile-time evaluator', 'Runs comptime code'));
  if (cfg.memory === 'ownership') stages.push(stage('Borrow checker', 'Moves and lifetimes'));
  if (cfg.memory === 'arc') stages.push(collects(cfg) ? stage('Memory', `Left to ${TARGETS[cfg.target].name}`) : stage('ARC pass', 'Inserts retain / release'));
  if (cfg.execution === 'aot') {
    const [optimizer, codegen] = {
      llvm: ['LLVM passes: inlining, vectorizing', 'LLVM'], cranelift: ['Cranelift: quick, light passes', 'Cranelift'], both: ['Light, as this is a debug build', 'Cranelift; LLVM for releases'],
      qbe: ['QBE: SSA, basic passes', 'QBE, then the system assembler'], own: ['SSA, inlining', 'Your own code generator'],
    }[cfg.backend];
    stages.push(stage('IR optimizer', optimizer), stage('Native codegen', codegen));
  }
  if (cfg.execution === 'vm') stages.push(stage('Bytecode compiler', 'AST to opcodes'), stage('Virtual machine', 'Dispatch loop'));
  if (cfg.execution === 'interpreted') stages.push(stage('Tree-walk evaluator', 'Visits AST nodes'));
  if (cfg.execution === 'transpiled') stages.push(stage(`${TARGETS[cfg.target].name} emitter`, 'Prints source code'), stage('Host toolchain', TARGETS[cfg.target].tool));
  if (cfg.memory === 'gc' && !collects(cfg)) stages.push(stage('GC runtime', 'Tracing collector'));
  if (cfg.memory === 'manual') stages.push(stage('Allocator', 'alloc / free'));
  return stages;
}

const LATENCY = { vm: '4.2ms', llvm: '0.8ms', cranelift: '1.0ms', both: '1.0ms', qbe: '1.2ms', own: '1.1ms', js: '3.1ms', go: '1.0ms', rust: '0.8ms', c: '0.8ms', erlang: '3.4ms' };
export const estimatedLatency = (cfg) => LATENCY[{ aot: cfg.backend, transpiled: cfg.target }[cfg.execution] ?? cfg.execution] ?? '12.6ms';

// ---- implementation advice ------------------------------------------------
export function recommendedStack(cfg) {
  const host = {
    aot: {
      llvm: ['Backend', 'LLVM via Rust (inkwell) or C++', 'The strongest optimizer and the most architectures. Pin one LLVM version, as its API changes between releases.'],
      cranelift: ['Backend', 'Cranelift from Rust', 'A Rust library, so it fits a compiler written in Rust. Do inlining and other big optimizations in your own IR first.'],
      both: ['Backend', 'One IR of your own, with Cranelift and LLVM behind it', 'Start with Cranelift. Add LLVM when releases need the speed, and run every test on both.'],
      qbe: ['Backend', 'QBE, fed with its text format', 'Print the IR to a file and call qbe. It covers x86-64, ARM64 and RISC-V.'],
      own: ['Backend', 'Your own code generator, one architecture first', 'Begin with linear-scan register allocation, and compare its output with a C compiler.'],
    }[cfg.backend],
    vm: ['Backend', 'Register bytecode VM in Rust or Zig', 'Add a JIT with Cranelift later, once profiles show hot loops.'],
    interpreted: ['Backend', 'AST evaluator in TypeScript, Go or Rust', 'Resolve variables to slots before evaluating. It is the cheapest big speed-up.'],
    transpiled: {
      js: ['Backend', 'Emit modern JavaScript with source maps', `Keep the output readable. It doubles as your debugger for the first year.${cfg.intOverflow === 'big' ? '' : ' An Int has 64 bits and a JavaScript number only 53, so large values need BigInt.'}`],
      go: ['Backend', 'Emit Go and call go build', `Name the original file and line with //line, so errors lead there. ${DEEP}`],
      rust: ['Backend', 'Emit Rust and call cargo', `Share values through Arc, so the borrow checker never objects to the output. ${DEEP}`],
      c: ['Backend', 'Emit C11 and call the system compiler', 'Name the original file and line with #line, so errors and debuggers lead there.'],
      erlang: ['Backend', 'Emit Erlang and call erlc', 'Name the original file and line with -file. Loops become tail-recursive functions.'],
    }[cfg.target],
  }[cfg.execution];
  const front = {
    braces: ['Front end', 'Hand-written recursive descent + Pratt parser', 'Better error messages than a generator, about 1,000 lines.'],
    indent: ['Front end', 'Lexer emitting INDENT / DEDENT + Pratt parser', 'Keep all layout logic in the lexer so the parser stays context-free.'],
    keywords: ['Front end', 'Hand-written recursive descent + Pratt parser', 'Closing keywords make error recovery easy: resynchronize on end.'],
    sexpr: ['Front end', hasMacros(cfg) ? 'Reader + hygienic macro expander' : 'Reader + a table of special forms', `The reader is a weekend. ${hasMacros(cfg) ? 'Spend the time on macro hygiene.' : 'Spend the time on error messages, as every mistake looks like a list.'}`],
  }[cfg.blocks];
  const types = cfg.typing === 'dynamic'
    ? ['Semantics', 'Scope resolver with inline caches', 'Cache field and method lookups per call site.']
    : cfg.typing === 'gradual'
      ? ['Semantics', 'Bidirectional checker with a dynamic type', 'Insert casts at typed boundaries and blame the untyped side.']
      : cfg.inference === 'full'
        ? ['Semantics', 'Algorithm W with level-based generalization', 'Unification with levels is fast and compact.']
        : ['Semantics', 'Bidirectional type checker', 'Check against annotations, synthesize the rest.'];
  const memory = {
    gc: ['Memory', 'Mark-sweep first, MMTk when it matters', 'Precise stack maps are the hard part. Design them in early.'],
    ownership: ['Memory', 'Borrow checker over a MIR-like control-flow graph', 'Do not check lifetimes on the AST.'],
    arc: pure(cfg)
      ? ['Memory', 'Retain / release insertion', 'Immutable data cannot form cycles, so no cycle detector is needed. Mutate a value in place when it is uniquely referenced.']
      : ['Memory', 'Retain / release insertion with a cycle detector', 'Optimize away paired operations in the IR.'],
    manual: ['Memory', 'mimalloc plus a debug allocator', 'Ship leak and use-after-free detection from the first release.'],
  }[collects(cfg) ? 'target' : cfg.memory] ?? ['Memory', `Left to ${TARGETS[cfg.target].name}`, `Its garbage collector does the work. ${pure(cfg) ? 'Values are immutable, so use a persistent data structure for lists, which can grow without a full copy.' : 'Close files where the program says so, and never when a value is collected.'}`];
  const scheduler = { preempt: 'M:N scheduler with work stealing', cooperate: 'M:N scheduler without preemption', threads: 'One OS thread per task' }[cfg.scheduling];
  const turns = { preempt: 'Growable stacks, and a preemption check at every loop and call.', cooperate: 'Growable stacks. Tasks only yield when they wait, so warn about long loops.', threads: 'The OS does the scheduling. A thread pool keeps the cost of starting low.' }[cfg.scheduling];
  const heaps = { copy: 'a heap per actor', share: `one shared heap${cfg.memory === 'arc' ? ' and atomic reference counts' : ''}`, move: 'one heap and one owner per value' }[cfg.sharing];
  const conc = {
    async_await: ['Concurrency', 'State-machine transform on an event loop', 'libuv or io_uring underneath.'],
    csp_channels: ['Concurrency', scheduler, turns],
    actors: cfg.actorForm === 'server'
      ? ['Concurrency', `${scheduler}, with ${heaps}`, cfg.onCrash === 'restart' || hasSupervisors(cfg) ? `Keep the start arguments of every ${actorKeyword(cfg)}, so ${hasSupervisors(cfg) ? 'its supervisor' : 'the runtime'} can restart it.` : 'Handlers compile to a dispatch table from message to function.']
      : ['Concurrency', `${scheduler}, with ${heaps}`, hasSupervisors(cfg) ? 'Get supervisors right on one machine before connecting several.' : 'Add supervision before distribution.'],
  }[cfg.concurrency];
  const hosted = applies('target', cfg) && HOSTED[cfg.target]?.(cfg);
  const packages = {
    newest: ['Packages', 'PubGrub version solver', 'It explains conflicts in plain language. Cargo and uv use the same idea.'],
    minimal: ['Packages', 'Minimal version selection', 'A walk over the dependency graph. No solver needed.'],
    exact: ['Packages', 'Content-addressed store', 'Several versions of a package live side by side, so names need the version in them.'],
  }[cfg.versioning];
  const tools = cfg.editor === 'lsp'
    ? ['Tooling', 'Language server on the compiler front end', 'Add error recovery to the parser, so completion works in incomplete code.']
    : ['Tooling', 'A tree-sitter or TextMate grammar', 'Generate it from the EBNF, so the two cannot disagree.'];
  return [front, types, host, memory, hosted ? ['Concurrency', ...hosted] : conc, packages, tools].map(([role, choice, why]) => ({ role, choice, why }));
}

export function roadmap(cfg) {
  const lisp = cfg.blocks === 'sexpr';
  const checks = cfg.typing === 'dynamic' ? 'a scope resolver' : cfg.typing === 'gradual' ? 'a gradual checker' : cfg.inference === 'full' ? 'global type inference' : 'a bidirectional type checker';
  const native = { llvm: 'through LLVM', cranelift: 'through Cranelift', both: 'through Cranelift, and through LLVM for releases', qbe: 'through QBE', own: 'with your own code generator' }[cfg.backend];
  const target = { aot: `native code ${native}`, vm: 'a bytecode VM', interpreted: 'a tree-walk evaluator', transpiled: `${cfg.target === 'erlang' ? 'an' : 'a'} ${TARGETS[cfg.target].name} emitter` }[cfg.execution];
  const mem = { gc: 'a mark-sweep collector', ownership: 'the borrow checker', arc: 'reference counting', manual: 'the allocator and a leak checker' }[cfg.memory];
  const conc = { async_await: 'an async event loop', csp_channels: 'the task scheduler and channels', actors: `${cfg.actorForm === 'server' ? `${actorKeyword(cfg)}s with mailboxes` : 'actor mailboxes'}${hasSupervisors(cfg) ? ', then supervisors' : ''}` }[cfg.concurrency];
  const err = { result: 'Result with ? propagation', exceptions: 'exception unwinding', multi_return: 'multiple return values' }[cfg.errors];
  return [
    { title: lisp ? 'Reader and lists' : 'Lexer and parser', time: lisp ? 'Week 1' : 'Weeks 1–3', text: `Turn the exported EBNF into ${lisp ? 'a reader and macro expander' : cfg.blocks === 'indent' ? 'an indentation-aware lexer and a Pratt parser' : 'a Pratt parser'}. Use the sample programs as golden tests.` },
    { title: 'Semantics', time: cfg.typing === 'dynamic' ? 'Weeks 3–4' : 'Weeks 4–9', text: `Add ${checks}${cfg.matching === 'match' ? ' with exhaustiveness checking for match' : ''}, and ${err}.` },
    { title: 'Execution', time: cfg.execution === 'interpreted' ? 'Weeks 5–6' : 'Weeks 8–16', text: `Build ${target}. ${cfg.execution === 'interpreted' ? 'Resolve variables ahead of time to keep it usable.' : 'Prototype with a tree-walk evaluator first, so semantics settle before code generation.'}` },
    { title: 'Runtime', time: 'After that', text: `Add ${collects(cfg) ? '' : `${mem} and `}${conc}${applies('target', cfg) ? `, in a small ${TARGETS[cfg.target].name} library that every program uses` : ''}.${cfg.ffi !== 'none' ? ' Call one small C library early, as it tests the memory layout of values.' : ''}` },
    { title: 'Standard library', time: 'Along the way', text: `Start with strings, lists and maps. ${cfg.stdlib === 'large' ? 'Then files and the network, which people will expect from the first day.' : 'Publish files and network as the first packages, which also tests the package manager.'}` },
    { title: 'Modules and packages', time: 'Before others use it', text: `Resolve imports ${{ relative: 'by relative path', root: 'from the project root', search: 'along the search path' }[cfg.resolution]} and ${cfg.registry === 'git' ? 'fetch packages from Git' : 'open a small registry'}. ${cfg.lockfile === 'lock' ? 'Write the lockfile from the first version on.' : 'Without a lockfile, make version selection predictable first.'}` },
    { title: 'Tooling', time: 'Before 1.0', text: `Ship ${[cfg.testing !== 'none' && 'a test runner', cfg.formatter !== 'none' && 'a formatter', cfg.docComments !== 'none' && cfg.docOutput !== 'editor' && 'a documentation generator', cfg.editor === 'lsp' ? 'a language server' : 'syntax highlighting'].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1')}${cfg.toolchain === 'single' ? ', all behind one command' : ', each as its own tool'}.` },
  ];
}
