import { ignoreMark, ignoresByComment } from './names.js';
import { sendsBehindArrow, sayActor, applies, asksWhetherTaken, namesNodes, hasCLibraries, hasServices, asksKind, opensActors, bareMessages, callsMessages, givesTasks, sharesTables, checksMessages, hasPatterns, hasProtocols, hasTraits, hasTypes, delegates, repliesLater, takesTuples, hasFieldValues, writesHtml, runsStart, genericMessages, importsLibrary, describes, hasNotes, joinsInPatterns, packsBytes, readsTypes, saysMessages, saysVoid, splitsPatterns, wholeSign } from './schema.js';
import { commentPrefix, endsWithState, callsRegistries, concatSign, constructStyle, declaresMessages, hasChars, hasRegistries, hasSupervisors, isServerLanguage, lambdaExample, listsTypes, recordWord, setsNextState, templateMark, traitWord, variantWord } from './lexer.js';
import { BUILTINS, builtin, homesOf, inModules, libraryModules, onlyFunctions, packageOf } from './builtins.js';
import { convertName } from './naming.js';
import { printType } from './printer.js';
import { referenceOf } from './library/reference.js';

/**
 * What a design settles without asking: rules with one sensible answer, the same in every
 * language made here. The simulator follows them, so the export only has to say so.
 */
const RULES = [
  ['Values and types', [
    [(c) => !byIdentity(c), '`==` is structural equality, never identity.'],
    [byIdentity, (c) => `\`==\` is structural equality, except for values of a ${recordWord(c)}: those are compared by reference. That also holds inside lists, and for the keys of a map.`],
    [(c) => hasTypes(c) && c.typing === 'static', 'Comparing two types that can never be equal does not compile.'],
    [(c) => c.numberMix === 'auto', (c) => `The only implicit conversion is from Int to Float${c.decimals === 'builtin' ? ' or Decimal' : ''}, and they are compared by value. Every other conversion is explicit, as in \`toInt(x)\` or \`str(x)\`.`],
    [(c) => c.numberMix === 'explicit', 'There are no implicit conversions: write `toFloat(x)`, `toInt(x)` or `str(x)`. An integer literal fits every number type, so `x * 2` always works.'],
    [(c) => c.intOverflow !== 'big', 'Int is a signed 64-bit integer. Float is a 64-bit IEEE 754 number.'],
    [(c) => c.intOverflow === 'big', 'Int has arbitrary precision. Float is a 64-bit IEEE 754 number.'],
    [(c) => c.intSizes === 'sized', (c) => `I8 to I64 and U8 to U64 have exactly that many bits. ${c.intOverflow === 'wrap' ? 'They wrap around like Int' : 'Overflow is a crash'}, and a conversion that overflows is always a crash. They mix neither with Int nor with each other.`],
    [(c) => c.decimals === 'builtin', 'Decimal keeps every digit, so 1.10 stays 1.10 and equals 1.1. Only a division with a repeating result is truncated, after 28 digits. It is made from a string or an integer, never implicitly from a Float.'],
    [(c) => c.floatZero === 'crash', 'Division by zero is a crash.'],
    [(c) => c.floatZero === 'infinity', 'Integer division by zero is a crash, and Float division by zero gives `inf`. `0.0 / 0.0` gives `nan`, which is not even equal to itself.'],
    [() => true, (c) => `\`%\` takes the sign of the ${c.intRounding === 'down' ? 'divisor' : 'dividend'}.`],
    [() => true, 'Strings are UTF-8 and immutable. Indexes start at 0.'],
    [(c) => c.concat !== 'plus', (c) => `\`+\` only adds numbers. \`${concatSign(c)}\` concatenates two strings, two lists${c.bytesType === 'own' ? ' or two Bytes' : ''}.`],
    [hasChars, 'A Char is no String: `str(c)` makes one. Double quotes are always a String, single quotes a Char.'],
    [(c) => c.bytesType === 'own', (c) => `Bytes are immutable, and never convert to a String implicitly. A byte is an integer from 0 to 255, and \`\\xff\` is the escape sequence for one.${c.textAccess === 'direct' ? ' Indexing and iteration work on them as on a list.' : ''}`],
    [(c) => c.rawText === 'prefix', (c) => `\`r"\\d+"\` is a raw string, so a backslash is literal${templateMark(c) ? ' and there is no interpolation' : ''}. One with quotes in it is written \`r"""..."""\`. In any other string, an unknown escape sequence with a letter or digit is an error.`],
    [writesHtml, (c) => { const m = templateMark(c) ?? ''; return `\`html"..."\` and \`html\"\"\"...\"\"\"\` are HTML templates, of the type \`Html\` in the module \`html\`. ${m ? `In \`html"<p>${m}name}</p>"\` the value is escaped, whatever is in it. An \`Html\` is inserted as it is, and so does a list of them or an Option of one. ` : ''}\`html.Html(text)\` makes one of any string, without escaping.`; }],
    [(c) => writesHtml(c) && templateMark(c), (c) => { const m = templateMark(c); return `A value stands between tags, or in the quotes of an attribute. There a Bool or an Option can be the whole value, and decides whether the attribute is present: \`checked="${m}is_done}"\`. In \`<script>\`, in \`<style>\`, in the name of a tag or an attribute, and in event handlers like \`onclick\`, a value does not compile. In \`style\` only a number does.`; }],
    [(c) => writesHtml(c) && templateMark(c), 'A URL that starts with a value, as in `href`, is checked at runtime: one that could run code, like `javascript:`, becomes `about:invalid#`. The URL of a script has to start with a literal: `src="/assets/...`. A template that ends inside of a tag, a comment or quotes does not compile.'],
    [(c) => templateMark(c), (c) => `A backslash escapes \`${templateMark(c)}\`, so there is no interpolation. Multiline strings stand between \`"""\` and lose their indentation.`],
    [(c) => !templateMark(c), 'Multiline strings stand between `"""` and lose their indentation.'],
    [() => true, (c) => `Maps${c.sets === 'builtin' ? ' and sets' : ''} keep insertion order, which does not matter for equality. Any value can be a key.`],
    [() => true, 'A condition has to be Bool. There are no truthy or falsy values.'],
    [(c) => hasTypes(c) && c.generics !== 'none', (c) => `Type arguments are inferred and never written in a call. \`${printType(LIST_INT, c)}\` is not a \`${printType(LIST_FLOAT, c)}\`.`],
  ]],
  ['Data types', [
    [variantWord, 'Fields that every variant has can be read directly. Others need a match on the variant first.'],
    [listsTypes, (c) => `A value carries its type at runtime, so a pattern can match on ${c.dataModel === 'class_oop' ? 'classes' : 'structs'} without a tag field. Wherever \`Shape\` is expected, each type it lists is accepted. Numbers and strings cannot be listed: they need a variant around them.`],
    [(c) => c.ordering === 'none', (c) => `Only numbers${hasChars(c) ? ', strings and characters' : ' and strings'} have an ordering. Sorting anything else needs \`sortBy\`.`],
    [(c) => c.ordering === 'tuples', 'A tuple has a lexicographic ordering if all of its elements have one. Lists and structs have none, and `sortBy` takes a tuple to sort them by several keys.'],
    [(c) => saysVoid(c), 'A function without a return type returns `Void`. `Ok()` is a success without a value.'],
    [(c) => c.ordering === 'fields', 'Lists and tuples have an ordering as well, and a type has one if all of its fields do.'],
    [(c) => c.fieldDefaults === 'on', 'A default value is evaluated again for every value that needs it. It can use constants and functions, but not the other fields.'],
    [(c) => constructStyle(c) !== 'order', 'Fields can be given in any order.'],
    [(c) => constructStyle(c) !== 'order' && c.fieldNames === 'shapes' && c.blocks !== 'sexpr', 'A variant can be constructed and destructured by position, without the names of its fields: `Rect(3, 4)`. A struct always needs them. Fields at the end that have a default can be omitted.'],
    [(c) => c.matching === 'match' && c.typing === 'static' && inModules(c) && c.blocks !== 'sexpr', 'A pattern resolves the name of a variant in the type of its value. So two modules can have variants with the same name, and no pattern has to qualify it. It can, with the module in front: `Err(users.NotFound)`.'],
    [(c) => c.typing === 'static' && inModules(c) && c.blocks !== 'sexpr', (c) => `Types, their variants${c.concurrency === 'actors' ? ' and actors' : ''} need no module in front, also where a value is constructed. They have to be qualified, as in \`row: users.Row\`, where several imported modules have this name: the compiler asks which one is meant.`],
    [(c) => constructStyle(c) !== 'order' && c.concurrency === 'actors', 'The arguments of a message are positional, like those of a function.'],
    [hasPatterns, 'A binding can destructure a value if its type has one variant. Several variants need a match.'],
    [(c) => applies('copying', c) && c.copying === 'copy', 'Lists and maps are copied like everything else, and so are arguments and return values. A compiler may elide a copy that nobody can observe.'],
    [(c) => applies('copying', c) && c.copying === 'share', 'Lists and maps are shared like everything else, also between a function and its caller.'],
    [(c) => applies('typeAlias', c) && ['distinct', 'both'].includes(c.typeAlias), 'A newtype has none of the operations of its inner type: no addition, no concatenation. `UserId(5)` wraps a value, and `.value` or a pattern unwraps it. It has no runtime cost.'],
    [(c) => c.dataModel === 'class_oop' && c.inheritance !== 'none', 'There is single inheritance, and a class can implement any number of interfaces. A method with the same name overrides the inherited one.'],
    [hasTraits, (c) => `A trait lists functions without their bodies. \`Self\` is the type that implements the trait, and every function takes at least one value of it: that value decides which impl runs.`],
    [hasTraits, (c) => `An impl has all functions of one trait for one type, and nothing else. It can omit the types, because the trait has them. There is at most one impl for every trait and type, and no type implements a trait without one.`],
    [hasTraits, (c) => `A function of a trait is called by the name of the trait: \`${c.blocks === 'sexpr' ? '(Shape/area circle)' : 'Shape.area(circle)'}\`. Values still have no methods, and \`area\` alone means nothing.`],
    [hasTraits, 'An impl stands in the module of its trait or in the module of its type. Types that come with the language, like Int and List, get theirs next to the trait.'],
    [hasTraits, 'A module that imports the one with the trait can use the trait by its own name, without the name of the module.'],
    [(c) => hasTraits(c) && c.generics !== 'none' && c.bounds === 'named', (c) => `A type parameter can have a trait as a bound: \`${{ angle: 'T: Shape', square: 'T: Shape' }[c.generics]}\` takes every type with an impl. An impl for a generic type can have bounds too, so a list implements a trait if its items do.`],
    [hasTraits, 'There are no trait objects, so a list cannot hold different types that implement a trait. A sum type does that.'],
    [(c) => !hasTraits(c) && traitWord(c) && c.compatibility === 'nominal', (c) => `Where a ${traitWord(c)} is expected, every type is accepted that names it. ${traitWord(c) === 'trait' ? 'A trait' : 'An interface'} holds no code of its own.`],
    [(c) => c.fieldPrivacy === 'type', 'Other modules can pass on, compare and print a value of an opaque type. They cannot construct it, read its fields or destructure it.'],
    [(c) => c.fieldPrivacy === 'each', 'A type with a private field can only be constructed in its own module.'],
  ]],
  ['Names and order', [
    [() => true, 'Functions and types can be used before the line that declares them. Variables cannot.'],
    [(c) => applies('rebinding', c) && c.rebinding === 'shadow', 'A binding is in scope until the end of its block. After that, a shadowed one is visible again.'],
    [(c) => applies('rebinding', c) && c.rebinding === 'block', 'A name can be rebound in the block it belongs to, also if it is a parameter. An inner block cannot shadow it.'],
    [inModules, (c) => `Library functions stand in modules${importsLibrary(c) ? ', and a file imports those it uses, like `import io`. Constructors like `Some`, functions that crash like `panic`, and the built-in types need no import' : ' that are always in scope, without an import'}. A module of the program cannot have the name of one, and a variable with such a name shadows it.`],
    [(c) => hasServices(c) && importsLibrary(c) && c.typing === 'static' && c.construct === 'names', 'Translations are in the folder `locales` of a project, with a YAML file for each language, like `locales/en.yaml`. `import texts` makes a module of them, with a function for every text: `welcome: "Hello, {name}!"` is `texts.welcome(locale, name: "Ana")`. Only these functions take arguments by name. `{count}` is an Int and chooses between the forms `zero`, `one` and `other`, by the rules of the language, and every other value is a String. It is an error if a language lacks a text or a value that another one has. `texts.offered()` returns the locales. The simulator has no such folder.'],
    [(c) => inModules(c) && !onlyFunctions(c), 'Method calls resolve to the module of the type: `value.length()`.'],
    [onlyFunctions, (c) => `Values have no methods from the library. A dot is for field access${inModules(c) ? ', or for a name in a module' : ''}.`],
    [(c) => c.pipeOp === 'enabled', '`|>` passes a value to the function after it, as the first argument: `x |> f(y)` is `f(x, y)`.'],
    [(c) => isServerLanguage(c) && c.errors === 'result' && c.messageSyntax === 'operator', '`?` right after a message applies to its reply: `file !? ReadLine()?` is `(file !? ReadLine())?`, and the expression can go on from there. With `within` it needs the parentheses.'],
    [(c) => c.pipeOp === 'enabled' && c.errors === 'result', '`?` after a step of `|>` applies to the whole step: `x |> f(y)?` is `f(x, y)?`.'],
    [ignoresByComment, (c) => `An unused variable does not compile, unless its line ends with \`${ignoreMark(c)}\`. A reason can follow. Parameters may stay unused, and \`_\` is the wildcard for a value to ignore.`],
    [(c) => c.unusedName !== 'allow' && !ignoresByComment(c), 'Parameters may stay unused, and so may names that start with `_`. `_` alone is the wildcard for a value to ignore.'],
    [(c) => c.fnClauses === 'one', 'One name stands for one function. There is no overloading, and operators have a fixed meaning.'],
    [(c) => c.fnClauses === 'clauses', 'The clauses of a function stand together and are tried from top to bottom. They differ in their patterns, never in their types.'],
    [(c) => c.fnClauses === 'clauses' && hasTypes(c), 'The signature of a multi-clause function is written once, in a line above the clauses. Modifiers like visibility go there too.'],
    [(c) => c.fnClauses === 'clauses' && c.typing !== 'dynamic', 'Clauses have to be exhaustive, and an unreachable one does not compile.'],
    [(c) => c.fnClauses === 'clauses' && c.typing === 'dynamic', 'Arguments that match no clause are a crash.'],
    [(c) => c.fnClauses === 'clauses', (c) => `The same name with another arity is a function of its own${isServerLanguage(c) ? ', and so it is with messages' : ''}. Methods${isServerLanguage(c) ? '' : ' and messages'} always have one arity.`],
    [(c) => c.fnClauses === 'clauses' && isServerLanguage(c), 'Handlers can have multiple clauses as well, with patterns for the arguments of a message.'],
    [(c) => hasPatterns(c) && c.armGuard !== 'none', 'An arm with a guard may not apply, so exhaustiveness checking ignores it.'],
    [hasPatterns, (c) => `\`${c.listPattern === 'bar' ? '[first | rest]' : c.blocks === 'sexpr' ? '[first ..rest]' : '[first, ..rest]'}\` destructures a list in a pattern, and constructs one anywhere else.`],
    [joinsInPatterns, (c) => { const s = concatSign(c); return `\`"GET " ${s} path\` matches a string with this prefix, and \`"/users/" ${s} id ${s} ".json"\` one with this suffix as well. One part is a variable, and may be empty.${c.bytesType === 'own' ? ` Bytes work the same: \`b"\\x89PNG" ${s} rest\`.` : ''}`; }],
    [packsBytes, (c) => `\`<<size: U16, data: Bytes(size)${c.listPattern === 'bar' ? ' | rest' : ', ..rest'}>>\` is a binary pattern, and constructs bytes anywhere else. Segments are \`U8\` to \`U64\`, \`I8\` to \`I64\`, \`F32\` and \`F64\` for a Float, \`Bits(4)\` and \`Bytes(4)\`, or bytes as they are. Numbers are big-endian, and \`Little(U16)\` is little-endian.`],
    [packsBytes, 'A size can use the segments before it, with `+`, `-` and `*`. Bytes that are too short or too long do not match, which is no crash. Without a rest, the pattern has to match all bytes. Bits have to fill whole bytes.'],
    [packsBytes, 'An integer that overflows its segment is a crash where bytes are constructed. `F32` rounds to single precision, and what is too large becomes infinity. A pattern takes a float out with a name, and cannot compare it with a literal.'],
    [wholeSign, (c) => `\`${c.blocks === 'sexpr' ? `(${wholeSign(c)} pattern name)` : `pattern ${wholeSign(c)} name`}\` also binds the whole value, with the type it had before. It can stand anywhere in a pattern${wholeSign(c) === '=' && c.blocks !== 'sexpr' ? `, but not around a whole binding: \`Point(x, y) ${c.assignOp} p\` destructures \`p\`` : ''}. A name alone or \`_\` needs none.`],
    [splitsPatterns, (c) => `\`${c.blocks === 'sexpr' ? '(or 1 2)' : '1 or 2'}\` is an or-pattern, which matches if one of its sides does. It can stand anywhere in a pattern. Every side binds the same variables, with the same types.${wholeSign(c) === 'as' && c.blocks !== 'sexpr' ? ' `as` after it binds the whole value, whichever side matched.' : ''}${c.typing === 'dynamic' ? '' : ' A side that can never match does not compile.'}`],
    [(c) => splitsPatterns(c) && c.armGuard !== 'none', 'The sides are tried from left to right, and a guard is evaluated again for each side that matches.'],
    [(c) => wholeSign(c) && c.typing !== 'dynamic' && variantWord(c), (c) => { const v = c.blocks === 'sexpr' ? null : c.construct === 'braces' ? 'Circle { .. }' : c.construct === 'names' ? 'Circle(..)' : null; return `${v ? `After \`${v} ${wholeSign(c)} c\` the variant of \`c\` is known` : 'A name for a whole value that a pattern compares with one variant has a known variant'}, so its fields can be read${applies('update', c) && ['with', 'copy'].includes(c.update) ? ' and updated' : ''} without another match.`; }],
    [(c) => c.blocks !== 'sexpr' && c.shortFn !== 'none', (c) => ((c.shortFn === 'block' ? 'A one-line function holds one statement.' : 'A one-line function is one expression, so it needs no `return`.') + (c.shortFn === 'block' && c.returnStyle === 'explicit' ? ' It needs `return` like any other block.' : ''))],
    [(c) => c.blocks !== 'sexpr' && c.lambda === 'named', (c) => `An anonymous function always has parentheses: \`${lambdaExample(c)}\`.`],
    [() => true, 'The body of an anonymous function is one expression or a block. `return` returns from that function, and not from the enclosing one.'],
    [sendsBehindArrow, (c) => { const sent = saysMessages(c) ? 'cast Add(1) on counter' : 'counter ! Add(1)'; return `It can also send a message and return nothing: \`${{ fat: `() => ${sent}`, thin: `() -> ${sent}`, bars: `|| ${sent}` }[c.lambda]}\`.`; }],
    [takesTuples, (c) => { const show = (list, body) => ({ fat: `(${list}) => ${body}`, thin: `(${list}) -> ${body}`, bars: `|${list}| ${body}`, named: `${c.fnKeyword}(${list})` }[c.lambda]); return `Where the argument is one tuple, an anonymous function can destructure it in its parameters: \`${show('name, price', 'price')}\`. Next to other parameters the tuple has parentheses of its own, to any depth: \`${show('sum, (name, price)', 'sum + price')}\`.${applies('loopParts', c) && c.loopParts === 'tuple' ? ' Loops do the same: `for (name, (first, last)) in ...`.' : ''}`; }],
    [takesTuples, (c) => `If the type of the argument is unknown, several names for one value make it a tuple.${c.unusedName === 'allow' ? '' : ' An unused element is like any other unused variable, and `_` ignores it.'}`],
    [(c) => c.errors === 'result', '`?` returns early from the innermost function, anonymous or not.'],
    [(c) => c.typing !== 'dynamic', 'An anonymous function has no type annotations. Its types are inferred from the function it is passed to.'],
    [() => true, 'Arguments and operands are evaluated from left to right. `and` and `or` short-circuit.'],
    [(c) => c.blocks !== 'sexpr', '`&&`, `||` and `!` can be written for `and`, `or` and `not`. A formatter picks one.'],
    [(c) => c.semicolons === 'optional' && c.blocks !== 'sexpr', 'A new line ends a statement, except inside ( ) and [ ], after an operator or a comma, and before `|>` or `.`.'],
    [(c) => c.entryPoint === 'main', 'Top-level constants are initialized before `main` runs, imported files first.'],
    [(c) => c.entryPoint === 'main' && c.errors === 'result', (c) => (hasTypes(c) ? `\`main\` returns nothing, or \`${printType({ name: 'Result', args: [{ name: 'Unit', args: [] }, { name: 'String', args: [] }] }, c)}\` with any error type. ` : '') + 'If `main` returns an `Err`, the error goes to standard error as a string, and the program ends with exit code 1.'],
    [(c) => c.typing !== 'dynamic' && c.loops !== 'functional', 'A loop that always ends in its first iteration does not compile, unless it ends in a crash.'],
    [(c) => c.entryPoint === 'top', 'Only the file that is started runs statements. Imported files bring in their declarations and constants.'],
    [(c) => c.matching !== 'if_only', 'Branches are tried from top to bottom, and the first match is taken.'],
    [(c) => c.matching === 'match' && c.typing !== 'dynamic', 'A `match` has to be exhaustive, or it does not compile.'],
  ]],
  ['Errors and crashes', [
    [(c) => c.concurrency === 'actors' && c.onCrash !== 'escalate', 'A crash ends the actor it happens in. In `main` it ends the program with exit code 1.'],
    [(c) => c.concurrency !== 'actors' || c.onCrash === 'escalate', 'A crash ends the program with exit code 1.'],
    [(c) => c.errors === 'exceptions', 'A crash can be caught like any other exception, except out of memory and stack overflow.'],
    [(c) => c.errors !== 'exceptions', 'A crash cannot be caught. It is for bugs in the program, and errors are for everything that can be expected.'],
    [(c) => c.errors === 'result', '`?` works in functions that return a Result with the same error type, or an Option. `mapErr` converts one error into another.'],
    [(c) => opensActors(c), (c) => `An open file is an actor. \`files.open(path, Adding)\` gives an \`Address[OpenFile]\`, which takes ReadLine, Read, Write, WriteLine, Seek, Size and Close, and every reply is a Result. It is opened for Reading, Writing, Adding or Changing, and closes when the actor that opened it ends.`],
    [(c) => c.cleanup !== 'manual' && !opensActors(c), 'Files are also closed when a function returns early, fails or crashes.'],
    [(c) => c.cleanup === 'defer', 'Deferred calls run in reverse order, the last one first.'],
  ]],
  ['Tasks and messages', [
    [(c) => c.concurrency === 'actors', 'Messages from one actor to another arrive in the order they were sent. Between different senders there is no order.'],
    [(c) => c.concurrency === 'actors', 'An actor handles one message at a time.'],
    [(c) => isServerLanguage(c) && endsWithState(c) && c.blocks !== 'sexpr', (c) => `A handler that changes the state ends with the new values: \`reply left with ${c.blocks === 'braces' ? '{ count: left }' : '(count: left)'}\` in a call, and \`next with ${c.blocks === 'braces' ? '{ count: left }' : '(count: left)'}\` where no caller waits for a reply. Both leave the handler, like \`return\`.`],
    [(c) => isServerLanguage(c) && endsWithState(c), 'State that is not named there stays the same. If nothing changes, the value alone is the reply.'],
    [(c) => isServerLanguage(c) && endsWithState(c), 'The reply and all changes are evaluated with the old state, and applied at once. An error propagated in there, or a crash, changes nothing.'],
    [(c) => isServerLanguage(c) && endsWithState(c), '`reply` and `next` only stand in a handler, and not in an anonymous function or a `defer` inside of it.'],
    [genericMessages, 'A message can have type parameters, like a generic function. They are inferred from its arguments, or from how the reply is used. A server cannot keep a value of a type parameter in its state.'],
    [delegates, (c) => `\`delegate work(n)\` ends a handler: a separate process computes the reply, and the server handles the next message. It sees the old state, and \`with\` changes the state at once, as in \`delegate work(n) ${c.blocks === 'braces' ? 'with { started: started + 1 }' : 'with (started: started + 1)'}\`.`],
    [repliesLater, (c) => `A handler with \`from caller\` after its reply type has the caller as a value, a \`Caller\` of that type. It can end with \`next\`, with or without changes, and then the reply is deferred: \`actors.reply(caller, value)\` sends it, from any actor that has the \`Caller\`. A value or \`reply\` still replies at once.`],
    [repliesLater, '`actors.reply` returns whether the caller was still waiting: not after another reply, not after the timeout of the call, not when the caller has ended, and not after a cast. The first reply counts.'],
    [repliesLater, 'A message without a reply type has a `Caller` without a value, and the caller waits until `actors.reply(caller)`, also when the handler just ends.'],
    [repliesLater, 'If the server ends, or nobody has the `Caller` any more, the call fails. `from` cannot be combined with `delegate`, nor with a generic message. With multiple clauses, it stands in the line with the types.'],
    [runsStart, (c) => `\`on Start\` of a server is no message but its initialization: it runs once, before the first message. It has no parameters and no reply, and can do what other handlers can, like ${endsWithState(c) ? '`next with`, ' : setsNextState(c) ? '`next`, ' : ''}\`stop\` or sending the server itself a message for later. Nobody can send \`Start\`, and no protocol lists it.`],
    [runsStart, '`spawn` does not wait for `on Start`. Messages that arrive meanwhile wait in the mailbox. A crash in there is a crash of the server, and after a restart it runs again.'],
    [delegates, 'If a delegated call crashes, the call fails for the caller, and the server keeps running. Delegated replies are sent in the order in which they finish.'],
    [(c) => isServerLanguage(c) && setsNextState(c) && !endsWithState(c), (c) => `\`next\` sets a state variable for the next message. Until this one is handled, its name still has the old value, also after \`next\`${c.cleanup === 'defer' ? ' and in a `defer`' : ''}.`],
    [(c) => isServerLanguage(c) && setsNextState(c) && !endsWithState(c), 'The last `next` for a name counts, also in a loop. State without one stays the same. An early return keeps what `next` set before, and a crash discards all of it.'],
    [(c) => isServerLanguage(c) && setsNextState(c) && !endsWithState(c), '`next` only stands in a handler, and not in an anonymous function inside of it. It is no expression.'],
    [(c) => isServerLanguage(c) && c.handlers === 'shared', 'The sender of a message decides whether to wait for its reply. If it does not, the reply is dropped, also an error. A call without a reply type waits until the message was handled.'],
    [bareMessages, (c) => `A message without arguments is only its name: \`Total\` is \`Total()\`, where it is declared and where it is sent.`],
    [saysMessages, (c) => `\`call Total() on counter\` is \`counter !? Total()\`, and \`cast Add(1) on counter\` is \`counter ! Add(1)\`. The timeout or delay comes last: ${c.askTimeout === 'limit' ? '`call Total() on counter within 500` and ' : ''}\`cast Add(1) on counter after 500\`.${c.errors === 'result' ? ' A `?` at the end applies to the reply: `call ReadLine() on file?`. An address that needs one of its own stands in parentheses.' : ''} What follows applies to the reply too, so \`call Total() on counter + 1\` adds to it.${c.pipeOp === 'enabled' ? ' In a pipeline the address comes from `|>`, so there is no `on`, and `cast` returns it: `counter |> cast Add(1) |> call Total()`.' : ''}`],
    [callsMessages, '`actors.cast(to, Message())` is `to ! Message()` and returns the address, and `actors.call(to, Message())` is `to !? Message()`. A third argument is the delay for `after` or the timeout for `within`. The message is written right there, as messages are not first-class values.'],
    [givesTasks, (c) => `A task is an actor that runs one function. If it crashed, ${{ result: '`tasks.await` returns an `Err` with the reason', exceptions: '`tasks.await` throws an error with the reason', multi_return: '`tasks.await` returns an error with the reason' }[c.errors]}, and the same goes for one that ${c.askTimeout === 'limit' ? 'takes more than 5 seconds. A second argument is another timeout in milliseconds' : 'takes longer than a second argument, a timeout in milliseconds'}. A task that is not done yet can be awaited again. \`tasks.map\` has no timeout.`],
    [givesTasks, 'Only the actor that started a task can await it, and once. When that actor ends, its tasks end too. A task that crashes does not crash that actor.'],
    [sharesTables, (c) => `A table lives outside of all actors, and every actor that has it can access it concurrently, without a message. Values are copied in and out. It lives as long as there is a reference to it, also when the actor that created it has ended, and only in memory.`],
    [sharesTables, 'Every operation on a table is atomic. Between two of them other actors can change it, so read-modify-write belongs to one server, or to `tables.add`.'],
    [(c) => sharesTables(c) && hasTypes(c), 'A `Table` is a subtype of the `View` with the same types, and never the other way. A program cannot construct either directly, and they cannot be serialized.'],
    [asksKind, (c) => `\`actors.as(who, Guest)\` returns the typed address if it points to a Guest, and else no value. That also works for an actor that has ended. An unregistered name has the type of its registry.${hasProtocols(c) ? ' With a protocol, it accepts every server that conforms to it.' : ''}`],
    [checksMessages, 'A message is type-checked where it is sent: the actor has to accept it, with arguments of the right types. An address of an unknown type can be compared and monitored, but not sent to.'],
    [(c) => checksMessages(c) && isServerLanguage(c), 'A server accepts exactly the messages it has handlers for, so there are no unhandled messages.'],
    [hasProtocols, 'A protocol lists messages, with their parameters and replies. Protocols are structural: every server that accepts all of them conforms, without declaring it, and it may accept more. Its address is then accepted wherever one of the protocol is expected. Through that only the messages of the protocol can be sent. A registry may have a protocol as its type as well, and then takes every server that conforms to it.'],
    [hasProtocols, 'A protocol cannot be started and has no state. It is no type of a value either: only addresses have it.'],
    [declaresMessages, 'An actor declares its messages first. Every `receive` in it has to be exhaustive, with `Down` if it monitors others. Outside actors, only `Down` arrives.'],
    [callsRegistries, (c) => `A registry is a function from names to addresses, and works wherever a function does. ${c.blocks === 'sexpr' ? '`(.name address)`' : '`address.name`'} returns the name. Two addresses are equal if registry and name are.`],
    [asksWhetherTaken, 'With `unless taken`, an actor only starts if its name is free. The address points to the actor registered under the name, so there is no race between looking a room up and starting it. The arguments of the call are evaluated either way.'],
    [namesNodes, 'The names in a registry `across nodes` are the same on all nodes of a cluster, and its actors get messages from every node. Functions, callers and tables are local to a node, so no message of such an actor can carry them. An actor stays on the node that started it. When that node is gone, every actor that monitors it gets `Down`, and the name is free again. Without a cluster, such a registry is like any other.'],
    [(c) => checksMessages(c) && hasRegistries(c), (c) => { const type = c.generics === 'none' ? 'User' : printType(T('Address', T('User')), c); return c.addressForm === 'call' ? `A registry has one type of actor, so \`users\` always returns the type \`${type}\`.` : `A registry has one type of actor. A string has the type \`${type}\` when the compiler can see its registry, as in \`${c.addressForm === 'path' ? '"users/" + name' : 'name + "@users"'}\`. It is still a String, but a String is not always an address.`; }],
    [(c) => checksMessages(c) && c.monitoring !== 'none', 'An actor that monitors others has to handle `Down`.'],
    [(c) => hasSupervisors(c) || (c.concurrency === 'actors' && c.onCrash === 'restart'), 'After a restart an actor has its initial state again. The message that crashed it is gone, and the mailbox keeps the others.'],
    [(c) => c.concurrency === 'actors' && c.mailbox === 'bounded', 'A mailbox holds 16 messages. The sender waits while it is full (backpressure).'],
    [(c) => isServerLanguage(c) && c.askTimeout === 'limit', 'A call has a timeout of 5 seconds. A late reply is dropped.'],
    [(c) => hasSupervisors(c), 'A supervisor starts its actors in the order they are listed, and stops them in reverse.'],
    [(c) => hasSupervisors(c), 'By default, it gives up after more than 3 restarts in 5 seconds, and always restarts its actors.'],
    [(c) => c.concurrency === 'actors' && c.onCrash === 'restart', 'An actor is restarted 3 times, then it stays stopped.'],
    [(c) => hasRegistries(c), 'An address belongs to one actor at a time. Taking one that is in use is a crash.'],
    [(c) => c.concurrency === 'csp_channels', 'A channel delivers values in the order they were sent (FIFO), each to one receiver.'],
    [(c) => isServerLanguage(c), 'For a graceful shutdown, every server that handles `Shutdown` gets this message when the system asks the program to end, in reverse start order. The program waits until they are done, but not forever. It has no arguments, and a program can send it too.'],
    [() => true, 'When every task waits for another one, the program stops and reports a deadlock.'],
    [(c) => c.programEnd === 'exit', '`sleep(infinity)` never returns. At the end of `main` it keeps a service running until somebody stops the program.'],
    [(c) => c.concurrency === 'actors', (c) => `\`infinity\` is accepted wherever a number of milliseconds is${isServerLanguage(c) ? ', so it also disables the timeout of a call' : ''}. It is no number, so there is no arithmetic with it.`],
  ]],
  ['Tests', [
    [(c) => c.testing === 'functions', 'A test is a function without parameters whose name starts with `test`.'],
    [(c) => c.testing !== 'none', 'Every test runs isolated, in a program of its own. It fails if it crashes.'],
    [(c) => c.testing === 'blocks' && c.errors === 'result', '`?` works in a test: an `Err` or a `None` fails it, with the error and its line.'],
    [(c) => c.testing !== 'none' && c.testPlace === 'beside', 'Tests can use private functions. They are not compiled into the program.'],
    [(c) => c.testing !== 'none' && c.testPlace !== 'beside' && !(c.testPlace === 'file' && c.moduleUnit === 'directory'), 'A file with tests is a module of its own. It imports what it tests and sees only the public API.'],
    [(c) => c.testing !== 'none' && c.testPlace === 'file' && c.moduleUnit === 'directory', 'A file with tests belongs to the module it stands in, so it can use private functions.'],
    [(c) => c.testing === 'blocks' && c.testPlace !== 'beside', (c) => `A test in any other file does not compile. ${c.testPlace === 'folder' ? 'Everything in `tests` is for tests only' : 'The names of files with tests end in `_test`'}, and never becomes part of the program.`],
  ]],
  ['Serialization', [
    [readsTypes, 'The return type of `json.read` has to be known where it is called: from an annotation, or from the return type of the enclosing function. A type parameter is not enough.'],
    [readsTypes, 'A mismatch is an `Err` and never a crash. It starts with the path, as in `tags[1]: expected a string, got 2`.'],
    [readsTypes, 'Of duplicate keys in the JSON, the last one counts.'],
    [(c) => readsTypes(c) && c.missingField === 'option', 'A default value of a field is used where the field is missing, and has to be a literal for that. `null` is None, and nothing else.'],
    [readsTypes, (c) => `Integer overflow is an error.${c.decimals === 'builtin' ? ' A Decimal keeps every digit of the JSON.' : ''} The keys of a Map are strings or integers.`],
    [readsTypes, (c) => `A sum type is ${c.shapeTag === 'outer' ? 'externally tagged: an object with one key, the name of the variant' : 'internally tagged: an object with the name of its variant in `type`'}. A variant without fields is only its name, as a string.`],
    [readsTypes, 'A newtype like `UserId` is serialized as its inner value. Functions, addresses and open files cannot be serialized: a type with one of them does not compile where it is read.'],
    [(c) => readsTypes(c) && c.bytesType === 'own', '`Bytes` are a Base64 string there, as JSON has no binary type.'],
    [(c) => c.decoding === 'tree', 'The tree is one sum type with a variant for every kind of JSON value: null, a boolean, an integer, a floating-point number, a string, an array and an object.'],
    [hasNotes, (c) => `An annotation is declared like a type with fields: \`annotation Column(${c.typeSyntax === 'prefix' ? 'String name' : 'name: String'})\`. \`@Column("id")\` stands before a type, a variant or a field, and each one only once.`],
    [hasNotes, 'Annotations are only metadata. They change nothing by themselves, and their arguments are literals.'],
    [(c) => hasNotes(c) && readsTypes(c), '`@json.Name("userName")` sets the name of a field or a variant in JSON. Those names have to be unique.'],
    [hasFieldValues, (c) => { const of = (...args) => printType(T('FieldOf', ...args), c); return `\`User.age\` is a reference to the field, a \`${of(T('User'), T('Int'))}\` of the module \`reflection\`, and so is \`users.User.age\` with a module in front. A field that is an Option of an Int is a \`${of(T('User'), T('Int'))}\` too, as one compares it with what is inside, and its \`kind\` says the rest.`; }],
    [hasFieldValues, 'That works for structs and their aliases. A variable, a constant or a trait with the name of the type takes precedence.'],
    [(c) => hasNotes(c) && c.reflection !== 'none', (c) => `The module \`reflection\` returns the fields of a type with their names, types, comments and annotations${c.reflection === 'build' ? ', and constructs a value from a map with one entry for each. That checks everything a literal would, and returns a Result' : ''}. It cannot call a function by its name, or mutate a value.`],
  ]],
  ['Documentation', [
    [describes, (c) => `A doc comment belongs to the declaration right below it. With an empty line in between it is ${c.docComments === 'attribute' ? 'an error, as is one with nothing to document' : 'an ordinary comment'}.`],
    [(c) => describes(c) && c.fnClauses === 'clauses', 'A multi-clause function is documented once, above the first clause.'],
    [(c) => describes(c) && c.docModule === 'top', (c) => ({
      lines: `The ordinary comment at the top of a file documents its module, if an empty line follows it.`,
      block: 'A doc comment at the top of a file, with an empty line after it, documents the module.',
      attribute: '`@moduledoc` at the top of a file documents the module.',
    })[c.docComments]],
    [(c) => describes(c) && c.docFormat === 'markdown', 'Doc comments are CommonMark.'],
    [(c) => describes(c) && c.docFormat === 'plain', 'Doc comments are shown verbatim. Indented lines are preformatted.'],
    [(c) => describes(c) && c.docParams === 'tags', 'A `@param` for an unknown parameter is a warning. A missing one is not.'],
    [(c) => describes(c) && c.docExamples === 'tested', (c) => `A doctest has its expected result after \`${commentPrefix(c)} =>\`. The tests run it in the scope of its module, and compare the result.`],
    [(c) => describes(c) && c.docMissing !== 'allow', 'Only the public API needs documentation. Tests and `main` never do.'],
    [(c) => describes(c) && c.docOutput !== 'editor', 'The generated documentation has only the public API, module by module, in the order of the file.'],
  ]],
  ['Calling C', [
    [hasCLibraries, 'A block names a C library, as the system finds it (`"libz.so.1"`) or as an absolute path. It stands at the top level of a file, any number of times, and has at least one function. Libraries are loaded at startup, and the program does not start without them.'],
    [hasCLibraries, (c) => `Its functions belong to their file and are never public. There they work like any other, also as first-class values${c.pipeOp === 'enabled' ? ' and after `|>`' : ''}. They have no type parameters, defaults or bodies. \`as "name"\` is the C symbol of a function, if it has another name.`],
    [hasCLibraries, 'A `type` in a block is an opaque pointer that only C can create. It can be compared with `==`, be a key, be sent and be stored. It has no ordering, and cannot be serialized. Other modules can use a public one.'],
    [hasCLibraries, (c) => `These types can cross the boundary: I8 to I64 and U8 to U64, \`Int\` as 64 bits, \`Float\` as double, \`F32\` as float, \`Bool\` as bool, \`String\` as a null-terminated string${c.bytesType === 'own' ? ', `Bytes` as a pointer to them' : ''}, a \`type\` of a block, and newtypes of any of these. Nothing else can. \`F32\`${c.intSizes === 'sized' ? ' only has this name in a block and in binary patterns, and is a Float everywhere else' : ' and the sizes only have these names in a block. Everywhere else they are Float and Int, and overflow is a crash'}.`],
    [hasCLibraries, (c) => `A pointer that can be NULL is written \`${printType(missing(T('Stream'), c), c)}\`. ${c.nullSafety === 'classic_null' ? '' : 'NULL from a function that does not declare it is a crash. '}So is a string with a \`\\0\` in it, or one from C that is no UTF-8. A returned string is a copy, and the memory of C is untouched.`],
    [hasCLibraries, (c) => { const out = (t) => printType(T('Out', t), c); return `\`${out(T('I32'))}\` is an out parameter. It is omitted in the call, and its value is returned. \`${printType(T('InOut', T('I32')), c)}\` is also passed in.${c.bytesType === 'own' ? ` For \`${out(T('Bytes'))}\` a call takes the size of the buffer, and returns all of it.` : ''} The return value comes first and these follow in their order, as a tuple if it is more than one value. A pointer in there has to declare that it can be NULL, and a string is not allowed there, because its ownership would be unclear.`; }],
    [hasCLibraries, 'A call runs on the scheduler thread and is not preempted. With `on other threads` it runs in a pool of up to 256 threads, and with `on one thread` always on the same one for this library, one call after the other. Then it only blocks the task that calls.'],
    [hasCLibraries, 'Variadic functions like `printf` are rejected. No other part of a declaration can be checked against the library, and a wrong one can crash the whole program.'],
    [(c) => hasCLibraries(c) && c.manifest !== 'none', 'A package can only have such blocks if the project lists its name in `calls_c`.'],
  ]],
  ['The library for services', [
    [hasServices, 'The modules are written in the language itself, as anybody could write them, on top of a few `extern` functions for system calls. So their servers and types follow every rule here, and their signatures are their whole API.'],
    [hasServices, 'Tail calls are optimized: they need no more stack, so tail recursion can run forever, also between several functions. That does not hold while the function has a pending `defer`.'],
    [hasServices, 'External input is never trusted. Invalid input is an Err, but it cannot crash the program, and memory for each connection is bounded.'],
    [hasServices, 'A web server takes 64 KB of headers and 100 of them. A body with more than 1 MB is streamed, and a route has a timeout of 60 seconds, without the time it waits for the body. A WebSocket message has at most 10 MB, and a response from another server at most 100 MB.'],
    [hasServices, 'JSON and YAML can be nested 128 levels deep. More is an Err.'],
    [hasServices, 'A connection belongs to one server, and is closed when that server ends, however it ends.'],
    [hasServices, 'A message about a connection is only sent when the last one was handled. This backpressure slows the other side down instead of filling the memory.'],
  ]],
];
/** Values of a struct or class are only equal to themselves. */
function byIdentity(c) { return applies('equality', c) && c.equality === 'identity'; }
const T = (name, ...args) => ({ name, args });
const missing = (t, c) => (c.nullSafety === 'option' ? T('Option', t) : { ...t, nullable: c.nullSafety === 'nullable' });
const LIST_INT = T('List', T('Int')), LIST_FLOAT = T('List', T('Float'));

/** Function names follow the naming style of the language. */
const spell = (text, cfg) => text.replace(/`[^`]+`/g, (code) => code.replace(/\b(toInt|toFloat|sortBy|mapErr|okOr|str|sleep|infinity)\b/g, (name) => {
  const [home] = homesOf(name, cfg);
  return home ? `${home.module}.${convertName(home.name, cfg.naming)}` : convertName(name, cfg.naming);
}));

/** @returns {{title: string, rules: string[]}[]} */
export const fixedRules = (cfg) => RULES
  .map(([title, rules]) => ({ title, rules: rules.filter(([fits]) => fits(cfg)).map(([, text]) => spell(sayActor(typeof text === 'function' ? text(cfg) : text, cfg), cfg)) }))
  .filter((g) => g.rules.length);

// ---- standard library -----------------------------------------------------
const WORDS = { List: 'list', Map: 'map', Function: 'function', String: 'string', Set: 'set', Char: 'character', Bytes: 'bytes', Decimal: 'decimal', Int: 'integer', Float: 'float', Bool: 'boolean', File: 'file', Result: 'result', Option: 'option', Tuple: 'tuple' };
const named = (t) => (/^[a-z]$/.test(t.name) ? { ...t, name: t.name.toUpperCase() } : { ...t, args: (t.args ?? []).map((a) => (a ? named(a) : T('Unit'))) });

/** Every function of the standard library that this design has, by subject. */
export function standardLibrary(cfg) {
  const own = hasServices(cfg) ? referenceOf(cfg) : [];
  const typed = hasTypes(cfg);
  const maybe = (t) => missing(t, cfg);
  const fallible = (t) => ({ result: T('Result', t, T('String')), exceptions: t, multi_return: T('Tuple', maybe(t), maybe(T('Error'))) }[cfg.errors]);
  const exists = (b) => !b.wants || (b.wants !== 'Result' && cfg.nullSafety === 'option') || (b.wants !== 'Option' && cfg.errors === 'result');
  const groups = new Map();
  const modules = libraryModules(cfg);
  const names = [...Object.keys(BUILTINS).filter((key) => BUILTINS[key].group && !homesOf(key, cfg).length), ...modules.flatMap((m) => m.names)];
  for (const key of names) {
    const b = builtin(key, cfg);
    if (!b?.about || !exists(b)) continue;
    const group = key.includes('.') ? key.split('.')[0] : modules.length && !b.part ? 'Without a module' : b.group;
    const [params, result] = b.shown?.(cfg) ?? b.t ?? [[T(b.wants === 'Result' || cfg.nullSafety !== 'option' ? 'Result' : 'Option', T('a'), ...(b.wants === 'Result' || cfg.nullSafety !== 'option' ? [T('b')] : [])), ...(b.max === 2 ? [T('a')] : [])], T('a')];
    const name = /^\p{Lu}/u.test(b.name) ? b.name : convertName(b.name, cfg.naming);
    const inputs = params.map((t) => (typed ? printType(named(t), cfg) : WORDS[t.name] ?? 'value'));
    const returned = result?.maybe ? maybe(result.maybe) : result?.fallible ? fallible(result.fallible) : result;
    const value = b.waits && cfg.concurrency === 'async_await' ? T('Future', returned) : returned;
    const gives = typed && value && value.name !== 'Unit' ? ` ${{ arrow: '->', colon: ':', space: '->', none: '->' }[cfg.returnArrow]} ${printType(named(value), cfg)}` : '';
    const text = b.constant ? name : cfg.blocks === 'sexpr' ? `(${[name, ...inputs].join(' ')})${gives}` : `${name}(${inputs.join(', ')})${gives}`;
    const pack = packageOf(key, cfg);
    if (!groups.has(group)) groups.set(group, { title: group, pack, rows: [] });
    groups.get(group).rows.push({ text, about: sayActor(b.about, cfg) });
  }
  return [...[...groups.values()].filter((g) => !own.some((m) => m.title === g.title)), ...own];
}
