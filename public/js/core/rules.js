import { ignoreMark, ignoresByComment } from './names.js';
import { applies, asksWhetherTaken, namesNodes, hasCLibraries, hasServices, asksKind, opensActors, bareMessages, callsMessages, givesTasks, sharesTables, checksMessages, hasPatterns, hasProtocols, hasTraits, hasTypes, delegates, repliesLater, takesTuples, hasFieldValues, writesHtml, runsStart, genericMessages, importsLibrary, describes, hasNotes, joinsInPatterns, packsBytes, readsTypes, saysMessages, saysVoid, wholeSign } from './schema.js';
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
    [(c) => !byIdentity(c), '`==` compares contents, never identity.'],
    [byIdentity, (c) => `\`==\` compares contents, except for values of a ${recordWord(c)}: those are equal if they are the same one. That also counts inside lists, and for the keys of a map.`],
    [(c) => hasTypes(c) && c.typing === 'static', 'Comparing two types that can never be equal does not compile.'],
    [(c) => c.numberMix === 'auto', (c) => `Only Int turns into Float${c.decimals === 'builtin' ? ' or Decimal' : ''} by itself, and they are compared by value. Every other conversion is written out, as in \`toInt(x)\` or \`str(x)\`.`],
    [(c) => c.numberMix === 'explicit', 'No value turns into another type by itself: write `toFloat(x)`, `toInt(x)` or `str(x)`. A whole number in the source fits every type of number, so `x * 2` always works.'],
    [(c) => c.intOverflow !== 'big', 'Int has 64 bits and a sign. Float is a 64-bit IEEE 754 number.'],
    [(c) => c.intOverflow === 'big', 'Int has no limit. Float is a 64-bit IEEE 754 number.'],
    [(c) => c.intSizes === 'sized', (c) => `I8 to I64 and U8 to U64 have exactly that many bits. ${c.intOverflow === 'wrap' ? 'They wrap around like Int' : 'A result that does not fit is a crash'}, and converting a number that does not fit is always one. They mix neither with Int nor with each other.`],
    [(c) => c.decimals === 'builtin', 'Decimal keeps every digit, so 1.10 stays 1.10 and equals 1.1. Only a division that never ends is cut off, after 28 digits. It is made from a text or a whole number, never from a Float in passing.'],
    [(c) => c.floatZero === 'crash', 'Dividing by zero is a crash.'],
    [(c) => c.floatZero === 'infinity', 'Dividing a whole number by zero is a crash, and dividing a Float gives `inf`. `0.0 / 0.0` gives `nan`, which is not even equal to itself.'],
    [() => true, (c) => `\`%\` takes the sign of the ${c.intRounding === 'down' ? 'right' : 'left'} side.`],
    [() => true, 'Text is UTF-8 and never changes. Positions start at 0.'],
    [(c) => c.concat !== 'plus', (c) => `\`+\` only adds numbers. \`${concatSign(c)}\` joins two texts, two lists${c.bytesType === 'own' ? ' or two Bytes' : ''}.`],
    [hasChars, 'A Char is no text: `str(c)` makes one. Double quotes always make a text, single quotes a Char.'],
    [(c) => c.bytesType === 'own', (c) => `Bytes never change, and never turn into a text by themselves. A byte is a number from 0 to 255, and \`\\xff\` writes one that is no letter.${c.textAccess === 'direct' ? ' Positions and loops work on them as on a list.' : ''}`],
    [(c) => c.rawText === 'prefix', (c) => `In \`r"\\d+"\` nothing is special, so a backslash stands for itself${templateMark(c) ? ' and there are no values in it' : ''}. If it has quotes, it stands in \`r"""..."""\`. In any other text, a backslash before a letter or digit has to mean something.`],
    [writesHtml, (c) => { const m = templateMark(c) ?? ''; return `\`html"..."\` and \`html\"\"\"...\"\"\"\` are a piece of a page, of the type \`Html\` in the module \`html\`. ${m ? `In \`html"<p>${m}name}</p>"\` the value is only text, whatever is in it. An \`Html\` goes in as it is, and so does a list of them or an Option of one. ` : ''}\`html.Html(text)\` makes one of any text, as it is.`; }],
    [(c) => writesHtml(c) && templateMark(c), (c) => { const m = templateMark(c); return `A value stands between tags, or in the quotes of an attribute. There a Bool or an Option can be all of it, and says whether there is an attribute at all: \`checked="${m}is_done}"\`. In \`<script>\`, in \`<style>\`, in the name of a tag or an attribute, and in one like \`onclick\`, a value does not compile. In \`style\` only a number does.`; }],
    [(c) => writesHtml(c) && templateMark(c), 'An address that a value begins, as in `href`, is checked when the page is made: one that could run something, like `javascript:`, becomes `about:invalid#`. Whose scripts run has to be written out: `src="/assets/...`. A page that ends inside of a tag, a comment or quotes does not compile.'],
    [(c) => templateMark(c), (c) => `A backslash before \`${templateMark(c)}\` makes it ordinary text. Text over several lines stands between \`"""\` and loses its indentation.`],
    [(c) => !templateMark(c), 'Text over several lines stands between `"""` and loses its indentation.'],
    [() => true, (c) => `Maps${c.sets === 'builtin' ? ' and sets' : ''} keep the order in which ${c.sets === 'builtin' ? 'things' : 'keys'} were added, and are equal without it. Any value can be a key.`],
    [() => true, 'A condition has to be Bool. Nothing else counts as true or false.'],
    [(c) => hasTypes(c) && c.generics !== 'none', (c) => `Type parameters are found out from the arguments and never written in a call. \`${printType(LIST_INT, c)}\` is not a \`${printType(LIST_FLOAT, c)}\`.`],
  ]],
  ['Data types', [
    [variantWord, 'Fields that every variant has can be read directly. Others need a look at the variant first.'],
    [listsTypes, (c) => `A value knows its own type at run time, so a pattern can tell ${c.dataModel === 'class_oop' ? 'classes' : 'structs'} apart without an extra field. Wherever \`Shape\` is expected, each type it lists fits. Numbers and texts cannot be listed: they need a shape around them.`],
    [(c) => c.ordering === 'none', (c) => `Only numbers${hasChars(c) ? ', texts and characters' : ' and texts'} have an order. Sorting anything else needs \`sortBy\`.`],
    [(c) => c.ordering === 'tuples', 'A tuple has an order if all of its parts do: the first parts that differ decide. Lists and structs have none, and `sortBy` takes a tuple to sort them by several things.'],
    [(c) => saysVoid(c), 'A function that says no type gives `Void`. `Ok()` is a result that worked and has nothing to carry.'],
    [(c) => c.ordering === 'fields', 'Lists and tuples have an order as well, and a type has one if everything in it does.'],
    [(c) => c.fieldDefaults === 'on', 'A default value is worked out again for every value that needs it. It can use constants and functions, but not the other fields.'],
    [(c) => constructStyle(c) !== 'order', 'Fields can be given in any order.'],
    [(c) => constructStyle(c) !== 'order' && c.fieldNames === 'shapes' && c.blocks !== 'sexpr', 'A shape of a type can be made and taken apart in order, without the names of its fields: `Rect(3, 4)`. A struct always needs them. Fields at the end that have a default can be left out.'],
    [(c) => c.matching === 'match' && c.typing === 'static' && inModules(c) && c.blocks !== 'sexpr', 'A pattern looks for the name of a shape in the type of its value. So two modules can have shapes with the same name, and no pattern has to say which one is meant. It can, with the module in front: `Err(users.NotFound)`. Making such a value takes the module if the name alone is not clear.'],
    [(c) => c.typing === 'static' && inModules(c) && c.blocks !== 'sexpr', 'A type can have its module in front, as in `row: users.Row`. It needs that where two imported modules have a type with this name.'],
    [(c) => constructStyle(c) !== 'order' && c.concurrency === 'actors', 'What a message carries is given and taken apart in order, like the arguments of a function.'],
    [hasPatterns, 'A binding can take a value apart if its type has one shape. Several shapes need branches.'],
    [(c) => applies('copying', c) && c.copying === 'copy', 'Lists and maps are copied like everything else, and so is what a function gets or gives back. A compiler may leave out a copy nobody can notice.'],
    [(c) => applies('copying', c) && c.copying === 'share', 'Lists and maps are shared like everything else, also between a function and its caller.'],
    [(c) => applies('typeAlias', c) && ['distinct', 'both'].includes(c.typeAlias), 'A new type can do nothing its inner type can: no adding, no joining. `UserId(5)` makes one, and `.value` or a pattern takes it out. It costs nothing at run time.'],
    [(c) => c.dataModel === 'class_oop' && c.inheritance !== 'none', 'A class extends one class at most and can have any number of interfaces. A function with the same name replaces the inherited one.'],
    [hasTraits, (c) => `A trait lists functions without their bodies. \`Self\` stands for the type that has the trait, and every function takes at least one value of it: that value decides which impl runs.`],
    [hasTraits, (c) => `An impl has all functions of one trait for one type, and nothing else. It can leave out the types, because the trait has them. There is one impl for every trait and type, and nothing has a trait without one.`],
    [hasTraits, (c) => `A function of a trait is called by the name of the trait: \`${c.blocks === 'sexpr' ? '(Shape/area circle)' : 'Shape.area(circle)'}\`. Values still have no methods, and \`area\` alone means nothing.`],
    [hasTraits, 'An impl stands in the module of its trait or in the module of its type. Types that come with the language, like Int and List, get theirs next to the trait.'],
    [hasTraits, 'A module that imports the one with the trait can use the trait by its own name, without the name of the module.'],
    [(c) => hasTraits(c) && c.generics !== 'none' && c.bounds === 'named', (c) => `A bound asks for a trait: \`${{ angle: 'T: Shape', square: 'T: Shape' }[c.generics]}\` takes every type with an impl. An impl for a type that holds others can ask for one too, so a list has a trait if what it holds has it.`],
    [hasTraits, 'A trait is no type of a value, so a list cannot hold different types that have it. A type with several shapes does that.'],
    [(c) => !hasTraits(c) && traitWord(c) && c.compatibility === 'nominal', (c) => `Where a ${traitWord(c)} is expected, every type fits that names it. ${traitWord(c) === 'trait' ? 'A trait' : 'An interface'} holds no code of its own.`],
    [(c) => c.fieldPrivacy === 'type', 'Other modules can pass an opaque value on, compare it and print it. They cannot make one, read its fields or take it apart.'],
    [(c) => c.fieldPrivacy === 'each', 'A type with a private field can only be made in its own module.'],
  ]],
  ['Names and order', [
    [() => true, 'Functions and types can be used before the line that declares them. Variables cannot.'],
    [(c) => applies('rebinding', c) && c.rebinding === 'shadow', 'A new binding counts until the end of its block. After that, the name means what it meant before.'],
    [(c) => applies('rebinding', c) && c.rebinding === 'block', 'A name can get a new value in the block it belongs to, also if it is a parameter. A block inside of that cannot use the name for something else.'],
    [inModules, (c) => `Functions of the library stand in modules${importsLibrary(c) ? ', and a file imports those it uses, like `import io`. What makes a value or crashes, like `Some` and `panic`, needs no import, and neither do the types of the language' : ' that are always there, without an import'}. A module of the program cannot have the name of one, and a variable with such a name hides it.`],
    [(c) => inModules(c) && !onlyFunctions(c), 'A value finds the module of its type by itself: `value.length()`.'],
    [onlyFunctions, (c) => `Values have no methods from the library. A dot stands before a field${inModules(c) ? ', or after a module' : ''}.`],
    [(c) => c.pipeOp === 'enabled', '`|>` hands a value to the function after it, as the first argument: `x |> f(y)` is `f(x, y)`.'],
    [(c) => isServerLanguage(c) && c.errors === 'result' && c.messageSyntax === 'operator', '`?` right after a message counts for its reply: `file !? ReadLine()?` is `(file !? ReadLine())?`, and the expression can go on from there. With `within` it needs the parentheses.'],
    [(c) => c.pipeOp === 'enabled' && c.errors === 'result', '`?` after a step of `|>` counts for the whole step: `x |> f(y)?` is `f(x, y)?`.'],
    [ignoresByComment, (c) => `A name nobody uses does not compile, unless its line ends with \`${ignoreMark(c)}\`. A reason can follow. Parameters may stay unused, and \`_\` alone is a place for a value nobody needs.`],
    [(c) => c.unusedName !== 'allow' && !ignoresByComment(c), 'Parameters may stay unused, and so may names that start with `_`. `_` alone is a place for a value nobody needs.'],
    [(c) => c.fnClauses === 'one', 'One name stands for one function. There is no overloading, and operators have a fixed meaning.'],
    [(c) => c.fnClauses === 'clauses', 'The versions of a function stand together and are tried from top to bottom. They differ in their patterns, never in their types.'],
    [(c) => c.fnClauses === 'clauses' && hasTypes(c), 'The types of a function with versions are written once, in a line above them. Modifiers like visibility go there too.'],
    [(c) => c.fnClauses === 'clauses' && c.typing !== 'dynamic', 'Versions that miss a case do not compile, and neither does one that can never run.'],
    [(c) => c.fnClauses === 'clauses' && c.typing === 'dynamic', 'Arguments that fit no version are a crash.'],
    [(c) => c.fnClauses === 'clauses', (c) => `The same name with another number of parameters is a function of its own${isServerLanguage(c) ? ', and so it is with messages' : ''}. Methods${isServerLanguage(c) ? '' : ' and messages'} always have one number.`],
    [(c) => c.fnClauses === 'clauses' && isServerLanguage(c), 'Handlers can have versions as well, one for each kind of content a message can have.'],
    [(c) => hasPatterns(c) && c.armGuard !== 'none', 'A branch with a condition may not apply, so it covers nothing.'],
    [hasPatterns, (c) => `\`${c.listPattern === 'bar' ? '[first | rest]' : c.blocks === 'sexpr' ? '[first ..rest]' : '[first, ..rest]'}\` takes a list apart in a pattern, and puts one together anywhere else.`],
    [joinsInPatterns, (c) => { const s = concatSign(c); return `\`"GET " ${s} path\` fits a text that starts like this, and \`"/users/" ${s} id ${s} ".json"\` one that ends like that as well. One part is open, and may be empty.${c.bytesType === 'own' ? ` Bytes work the same: \`b"\\x89PNG" ${s} rest\`.` : ''}`; }],
    [packsBytes, (c) => `\`<<size: U16, data: Bytes(size)${c.listPattern === 'bar' ? ' | rest' : ', ..rest'}>>\` takes bytes apart in a pattern, and makes them anywhere else. Parts are \`U8\` to \`U64\`, \`I8\` to \`I64\`, \`Bits(4)\` and \`Bytes(4)\`, or bytes as they are. The first byte of a number is the highest one, and \`Little(U16)\` turns that around.`],
    [packsBytes, 'A size can use the parts before it, with `+`, `-` and `*`. Bytes that are too short or too long do not fit, which is no crash. Without a rest, nothing may be left. Bits have to fill whole bytes.'],
    [packsBytes, 'A number that does not fit in its part is a crash where bytes are made.'],
    [wholeSign, (c) => `\`${c.blocks === 'sexpr' ? `(${wholeSign(c)} pattern name)` : `pattern ${wholeSign(c)} name`}\` also names the whole value, with the type it had before. It can stand at any part of a pattern${wholeSign(c) === '=' && c.blocks !== 'sexpr' ? `, but not around a whole binding: \`Point(x, y) ${c.assignOp} p\` takes \`p\` apart` : ''}. A name alone or \`_\` needs none.`],
    [(c) => c.blocks !== 'sexpr' && c.shortFn !== 'none', (c) => ((c.shortFn === 'block' ? 'A function on one line holds one statement.' : 'A function on one line is one value, so it needs no `return`.') + (c.shortFn === 'block' && c.returnStyle === 'explicit' ? ' It needs `return` like any other block.' : ''))],
    [(c) => c.blocks !== 'sexpr' && c.lambda === 'named', (c) => `Without a name, a function always has parentheses: \`${lambdaExample(c)}\`.`],
    [() => true, 'A function without a name holds one value or a whole block. `return` leaves that function, and not the one around it.'],
    [takesTuples, (c) => { const show = (list, body) => ({ fat: `(${list}) => ${body}`, thin: `(${list}) -> ${body}`, bars: `|${list}| ${body}`, named: `${c.fnKeyword}(${list})` }[c.lambda]); return `Where one tuple comes, a function without a name can have a name for each of its parts: \`${show('name, price', 'price')}\`. Next to other values the tuple has parentheses of its own, to any depth: \`${show('sum, (name, price)', 'sum + price')}\`.${applies('loopParts', c) && c.loopParts === 'tuple' ? ' Loops do the same: `for (name, (first, last)) in ...`.' : ''}`; }],
    [takesTuples, (c) => `If nothing says what comes, several names for one value make it a tuple.${c.unusedName === 'allow' ? '' : ' A part that nobody uses is like any other name nobody uses, and `_` leaves it out.'}`],
    [(c) => c.errors === 'result', '`?` leaves the function it stands in as well, with or without a name.'],
    [(c) => c.typing !== 'dynamic', 'A function without a name has no types written in it. They follow from the function it is given to.'],
    [() => true, 'Arguments and operands are evaluated from left to right. `and` and `or` stop as soon as the answer is known.'],
    [(c) => c.blocks !== 'sexpr', '`&&`, `||` and `!` can be written for `and`, `or` and `not`. A formatter picks one.'],
    [(c) => c.semicolons === 'optional' && c.blocks !== 'sexpr', 'A new line ends a statement, except inside ( ) and [ ], after an operator or a comma, and before `|>` or `.`.'],
    [(c) => c.entryPoint === 'main', 'Constants outside functions are computed before `main` runs, imported files first.'],
    [(c) => c.entryPoint === 'top', 'Only the file that is started runs statements. Imported files bring in their declarations and constants.'],
    [(c) => c.matching !== 'if_only', 'Branches are tried from top to bottom, and the first that fits is taken.'],
    [(c) => c.matching === 'match' && c.typing !== 'dynamic', 'A `match` that misses a case does not compile.'],
  ]],
  ['When something goes wrong', [
    [(c) => c.concurrency === 'actors' && c.onCrash !== 'escalate', 'A crash ends the actor it happens in. In `main` it ends the program with exit code 1.'],
    [(c) => c.concurrency !== 'actors' || c.onCrash === 'escalate', 'A crash ends the program with exit code 1.'],
    [(c) => c.errors === 'exceptions', 'A crash can be caught like any other exception, except running out of memory or stack.'],
    [(c) => c.errors !== 'exceptions', 'A crash cannot be caught. It is for mistakes in the program, and errors are for everything that can be expected.'],
    [(c) => c.errors === 'result', '`?` works in functions that return a Result with the same kind of error, or an Option. `mapErr` turns one error into another.'],
    [(c) => opensActors(c), (c) => `An open file is an actor. \`files.open(path, Adding)\` gives an \`Address[OpenFile]\`, which takes ReadLine, Read, Write, WriteLine, Seek, Size and Close, and every reply is a Result. It is opened for Reading, Writing, Adding or Changing, and closes when the actor that opened it ends.`],
    [(c) => c.cleanup !== 'manual' && !opensActors(c), 'Files are also closed when a function leaves early, fails or crashes.'],
    [(c) => c.cleanup === 'defer', 'What was put off last runs first.'],
  ]],
  ['Tasks and messages', [
    [(c) => c.concurrency === 'actors', 'Messages from one actor to another arrive in the order they were sent. Between different senders there is no order.'],
    [(c) => c.concurrency === 'actors', 'An actor handles one message at a time.'],
    [(c) => isServerLanguage(c) && endsWithState(c) && c.blocks !== 'sexpr', (c) => `A handler that changes the state ends by saying so: \`reply left with ${c.blocks === 'braces' ? '{ count: left }' : '(count: left)'}\` in a call, and \`next with ${c.blocks === 'braces' ? '{ count: left }' : '(count: left)'}\` where nobody waits for a reply. Both leave the handler, like \`return\`.`],
    [(c) => isServerLanguage(c) && endsWithState(c), 'What is not named there stays as it is. If nothing changes, the value alone is the reply.'],
    [(c) => isServerLanguage(c) && endsWithState(c), 'The reply and all changes are worked out with the old state, and only then does it change. An error handed on in there, or a crash, changes nothing.'],
    [(c) => isServerLanguage(c) && endsWithState(c), '`reply` and `next` only stand in a handler, and not in a function inside of it or in what is put off.'],
    [genericMessages, 'A message can leave types open, like a generic function. What it carries, or what its reply is used as, settles them. A server cannot keep a value of an open type in its state.'],
    [delegates, (c) => `\`delegate work(n)\` ends a handler: a process of its own works out the reply, and the server goes on with the next message. It sees the state as it was, and \`with\` changes that at once, as in \`delegate work(n) ${c.blocks === 'braces' ? 'with { started: started + 1 }' : 'with (started: started + 1)'}\`.`],
    [repliesLater, (c) => `A handler with \`from caller\` after its reply has whoever waits as a value, a \`Caller\` of the type of that reply. It can end with \`next\`, with or without changes, and then the reply comes later: \`actors.reply(caller, value)\` gives it, from any actor that has the \`Caller\`. A value or \`reply\` still replies at once.`],
    [repliesLater, '`actors.reply` says whether somebody still waited: not after another reply, not when the time of the call was over, not when whoever waited is gone, and not after a cast. The first reply counts.'],
    [repliesLater, 'A message without a reply has a `Caller` without a value, and whoever called waits until `actors.reply(caller)`, also when the handler just ends.'],
    [repliesLater, 'If the server ends, or nobody has the `Caller` any more, whoever waits hears that no reply comes. `from` does not go with `delegate`, nor with a message that leaves types open. With versions, it stands in the line with the types.'],
    [runsStart, (c) => `\`on Start\` of a server is no message: it runs by itself, once and before the first message. It takes nothing, replies nothing, and can do what other handlers can, like ${endsWithState(c) ? '`next with`, ' : setsNextState(c) ? '`next`, ' : ''}\`stop\` or sending the server itself a message for later. Nobody can send \`Start\`, and no protocol lists it.`],
    [runsStart, 'Whoever starts a server does not wait for `on Start`. Messages that come meanwhile wait until it is done. A crash in there is a crash of the server, and after a restart it runs again.'],
    [delegates, 'If what was delegated crashes, whoever waits hears that, and the server goes on. Replies that were delegated come in the order in which they are done.'],
    [(c) => isServerLanguage(c) && setsNextState(c) && !endsWithState(c), (c) => `\`next\` says what a part of the state is for the next message. Until this one is done, its name still gives the old value, also after \`next\`${c.cleanup === 'defer' ? ' and in what was put off with `defer`' : ''}.`],
    [(c) => isServerLanguage(c) && setsNextState(c) && !endsWithState(c), 'The last `next` for a name counts, also in a loop. A part without one stays as it is. Leaving a handler early keeps what `next` set before, and a crash drops all of it.'],
    [(c) => isServerLanguage(c) && setsNextState(c) && !endsWithState(c), '`next` only stands in a handler, and not in a function inside of it. It is no value.'],
    [(c) => isServerLanguage(c) && c.handlers === 'shared', 'Whoever sends a message decides whether to wait for its reply. If nobody does, the reply is dropped, also one that says what went wrong. Waiting for a message without a reply takes until it was handled.'],
    [bareMessages, (c) => `A message that carries nothing is only its name: \`Total\` is \`Total()\`, where it is declared and where it is sent.`],
    [saysMessages, (c) => `\`call Total() on counter\` is \`counter !? Total()\`, and \`cast Add(1) on counter\` is \`counter ! Add(1)\`. The time comes last: ${c.askTimeout === 'limit' ? '`call Total() on counter within 500` and ' : ''}\`cast Add(1) on counter after 500\`.${c.errors === 'result' ? ' A `?` at the end is about the reply: `call ReadLine() on file?`. An address that needs one of its own stands in parentheses.' : ''} What follows is about the reply too, so \`call Total() on counter + 1\` adds to it.${c.pipeOp === 'enabled' ? ' In a chain the address comes from `|>`, so there is no `on`, and `cast` gives it back: `counter |> cast Add(1) |> call Total()`.' : ''}`],
    [callsMessages, '`actors.cast(to, Message())` is `to ! Message()` and gives the address back, and `actors.call(to, Message())` is `to !? Message()`. A third argument is the time for `after` or `within`. The message is written right there, as it is no value of its own.'],
    [givesTasks, (c) => `A task is an actor that runs one function. If it crashed, ${{ result: '`tasks.await` gives an `Err` that says why', exceptions: '`tasks.await` throws an error that says why', multi_return: '`tasks.await` returns an error that says why' }[c.errors]}, and the same goes for one that ${c.askTimeout === 'limit' ? 'takes more than 5 seconds. A second argument is another limit in milliseconds' : 'takes longer than a second argument, a limit in milliseconds'}. A task that is not done yet can be asked again. \`tasks.map\` waits as long as it takes.`],
    [givesTasks, 'Only the actor that started a task can wait for it, and once. When that actor ends, its tasks end too. A task that crashes does not take that actor along.'],
    [sharesTables, (c) => `A table stands outside of all actors, and everybody who has it sees the same, at the same time and without a message. What goes in or comes out is a copy. It is there as long as anybody has it, also when the actor that made it is gone, and only in memory.`],
    [sharesTables, 'Every call on a table does one thing as a whole. Between two calls others can change it, so a value that depends on the one before belongs to one server, or to `tables.add`.'],
    [(c) => sharesTables(c) && hasTypes(c), 'A `Table` goes wherever a `View` of the same types is wanted, and never the other way. A program cannot make either by itself, and they are no data that can be written.'],
    [asksKind, (c) => `\`actors.as(who, Guest)\` gives the address with its kind if it leads to a Guest, and else nothing. It also knows this for an actor that is gone. A name that nobody has counts as what its registry holds.${hasProtocols(c) ? ' With a protocol, it fits every server that keeps it.' : ''}`],
    [checksMessages, 'A message is checked where it is sent: the actor has to accept it, with values of the right types. An actor whose kind is unknown can be compared and watched, but gets no messages.'],
    [(c) => checksMessages(c) && isServerLanguage(c), 'The handlers of a server are all it accepts, so no message arrives that nobody handles.'],
    [hasProtocols, 'A protocol names messages, with their values and answers. Every server that accepts them all in the same way keeps it, without saying so, and it may accept more. Its address then goes wherever one of the protocol is expected. Through that only the messages of the protocol can be sent. A registry may hold a protocol as well, and then takes every server that keeps it.'],
    [hasProtocols, 'A protocol starts nothing and has no state. It is no type of a value either: only addresses lead to it.'],
    [declaresMessages, 'An actor lists its messages first. Every `receive` in it covers all of them, and `Down` if it monitors others. Outside actors, only `Down` arrives.'],
    [callsRegistries, (c) => `A registry is a function from names to addresses, and works wherever a function does. ${c.blocks === 'sexpr' ? '`(.name address)`' : '`address.name`'} gives the name back. Two addresses are equal if registry and name are.`],
    [asksWhetherTaken, 'With `unless taken`, an actor only starts if its name is free. The address leads to whoever has the name, so everybody can ask for a room without knowing whether it is open. The values of the call are worked out either way.'],
    [namesNodes, 'The names in a registry `across nodes` are the same on all nodes of a cluster, and its actors get messages from everywhere. Functions, callers and tables only mean something where they were made, so no message of such an actor can carry them. An actor stays on the node that started it. When that is gone, whoever monitors the actor gets `Down`, and the name is free again. Without a cluster, such a registry is like any other.'],
    [(c) => checksMessages(c) && hasRegistries(c), (c) => { const type = c.generics === 'none' ? 'User' : printType(T('Address', T('User')), c); return c.addressForm === 'call' ? `A registry holds one kind of actor, so whatever \`users\` gives is of the type \`${type}\`.` : `A registry holds one kind of actor. A text has the type \`${type}\` when the compiler can see its registry, as in \`${c.addressForm === 'path' ? '"users/" + name' : 'name + "@users"'}\`. It is still a text, but a text is not always an address.`; }],
    [(c) => checksMessages(c) && c.monitoring !== 'none', 'An actor that monitors others has to handle `Down`.'],
    [(c) => hasSupervisors(c) || (c.concurrency === 'actors' && c.onCrash === 'restart'), 'After a restart an actor has its first state again. The message that crashed it is gone, and the others are still waiting.'],
    [(c) => c.concurrency === 'actors' && c.mailbox === 'bounded', 'A mailbox holds 16 messages. Whoever sends to a full one waits.'],
    [(c) => isServerLanguage(c) && c.askTimeout === 'limit', 'A call gives up after 5 seconds. The answer is dropped if it still comes.'],
    [(c) => hasSupervisors(c), 'A supervisor starts its actors in the order they are listed, and stops them in reverse.'],
    [(c) => hasSupervisors(c), 'It gives up after more than 3 restarts in 5 seconds, unless it says otherwise. An actor is always restarted, unless its line says otherwise.'],
    [(c) => c.concurrency === 'actors' && c.onCrash === 'restart', 'An actor is restarted 3 times, then it stays stopped.'],
    [(c) => hasRegistries(c), 'An address belongs to one actor at a time. Taking one that is in use is a crash.'],
    [(c) => c.concurrency === 'csp_channels', 'A channel hands values over in the order they were sent, each to one receiver.'],
    [(c) => isServerLanguage(c), 'When the system asks the program to end, every server that handles `Shutdown` gets this message, the last that started first. The program waits until they are done, but not for ever. It carries nothing, and a program can send it too.'],
    [() => true, 'When every task waits for another one, the program stops and says so.'],
    [(c) => c.programEnd === 'exit', '`sleep(infinity)` never comes back. At the end of `main` it keeps a service running until somebody stops the program.'],
    [(c) => c.concurrency === 'actors', (c) => `\`infinity\` goes wherever a number of milliseconds goes${isServerLanguage(c) ? ', so it also takes the limit off a call' : ''}. It is no number, so nothing can be calculated with it.`],
  ]],
  ['Tests', [
    [(c) => c.testing === 'functions', 'A test is a function without parameters whose name starts with `test`.'],
    [(c) => c.testing !== 'none', 'Every test runs in a program of its own, so none depends on what another one did. It fails if it crashes.'],
    [(c) => c.testing !== 'none' && c.testPlace === 'beside', 'Tests can use private functions. They are left out of the program itself.'],
    [(c) => c.testing !== 'none' && c.testPlace !== 'beside' && !(c.testPlace === 'file' && c.moduleUnit === 'directory'), 'A file with tests is a module of its own. It imports what it tests and sees only what is public.'],
    [(c) => c.testing !== 'none' && c.testPlace === 'file' && c.moduleUnit === 'directory', 'A file with tests belongs to the module it stands in, so it can use private functions.'],
    [(c) => c.testing === 'blocks' && c.testPlace !== 'beside', (c) => `A test in any other file does not compile. ${c.testPlace === 'folder' ? 'Everything in `tests` is for tests only' : 'The names of files with tests end in `_test`'}, and never becomes part of the program.`],
  ]],
  ['Data as text', [
    [readsTypes, 'The type that `json.read` gives has to be known where it is called: from a type that is written there, or from what the function around it gives back. A type parameter is not enough.'],
    [readsTypes, 'What does not fit is an `Err` and never a crash. It starts with the place, as in `tags[1]: expected a string, got 2`.'],
    [readsTypes, 'Of two fields with the same name in the text, the last one counts.'],
    [(c) => readsTypes(c) && c.missingField === 'option', 'A default value of a field is used where the field is missing, and has to be written out for that. `null` is None, and nothing else.'],
    [readsTypes, (c) => `Whole numbers have to fit in their type.${c.decimals === 'builtin' ? ' A Decimal keeps every digit of the text.' : ''} The keys of a Map are texts or whole numbers.`],
    [readsTypes, (c) => `A type with several shapes is ${c.shapeTag === 'outer' ? 'an object with one key, the name of the shape' : 'an object with the name of its shape in `type`'}. A shape without fields is only its name, as a text.`],
    [readsTypes, 'A type with one value inside, like `UserId`, is written as that value. Functions, addresses and open files are no data: a type with one of them does not compile where it is read.'],
    [(c) => readsTypes(c) && c.bytesType === 'own', '`Bytes` are a text in Base64 there, as JSON has no place for them.'],
    [(c) => c.decoding === 'tree', 'A tree is one type with a shape for every kind of value in JSON: null, a truth value, a whole number, a number, a text, a list and an object.'],
    [hasNotes, (c) => `An annotation is declared like a type with fields: \`annotation Column(${c.typeSyntax === 'prefix' ? 'String name' : 'name: String'})\`. \`@Column("id")\` stands before a type, a shape or a field, and each one only once.`],
    [hasNotes, 'Annotations are only data. They change nothing by themselves, and take values that are written out, not calculated.'],
    [(c) => hasNotes(c) && readsTypes(c), '`@json.Name("userName")` says what a field or a shape is called in JSON. Two of them cannot have the same name there.'],
    [hasFieldValues, (c) => { const of = (...args) => printType(T('FieldOf', ...args), c); return `\`User.age\` is the field itself, a \`${of(T('User'), T('Int'))}\` of the module \`reflection\`, and so is \`users.User.age\` with a module in front. A field that is an Option of an Int is a \`${of(T('User'), T('Int'))}\` too, as one compares it with what is inside, and its \`kind\` says the rest.`; }],
    [hasFieldValues, 'That works for structs and other names for them. If a variable, a constant or a trait has the name of the type, that one is meant.'],
    [(c) => hasNotes(c) && c.reflection !== 'none', (c) => `The module \`reflection\` gives the fields of a type with their names, types, comments and annotations${c.reflection === 'build' ? ', and makes a value from a map with one entry for each. That checks everything a literal would, and gives a Result' : ''}. It cannot call a function by its name, or change a value.`],
  ]],
  ['Documentation', [
    [describes, (c) => `A description belongs to the declaration right below it. With an empty line in between it is ${c.docComments === 'attribute' ? 'an error, as is one with nothing to describe' : 'an ordinary comment'}.`],
    [(c) => describes(c) && c.fnClauses === 'clauses', 'A function with several versions is described once, above the first.'],
    [(c) => describes(c) && c.docModule === 'top', (c) => ({
      lines: `The ordinary comment at the top of a file describes its module, if an empty line follows it.`,
      block: 'A description at the top of a file, with an empty line after it, describes the module.',
      attribute: '`@moduledoc` at the top of a file describes the module.',
    })[c.docComments]],
    [(c) => describes(c) && c.docFormat === 'markdown', 'The text is CommonMark.'],
    [(c) => describes(c) && c.docFormat === 'plain', 'The text is shown as it is written. Lines that are indented keep their form.'],
    [(c) => describes(c) && c.docParams === 'tags', 'A `@param` for something that is no parameter is a warning. A missing one is not.'],
    [(c) => describes(c) && c.docExamples === 'tested', (c) => `An example says what it gives behind \`${commentPrefix(c)} =>\`. The tests run it with the names of its module, and compare what comes out.`],
    [(c) => describes(c) && c.docMissing !== 'allow', 'Only what other modules can see needs a description. Tests and `main` never do.'],
    [(c) => describes(c) && c.docOutput !== 'editor', 'The manual has only what is public, module by module, in the order of the file.'],
  ]],
  ['Calling C', [
    [hasCLibraries, 'A block names a C library, as the system finds it (`"libz.so.1"`) or as a whole path that begins with `/`. It stands at the top level of a file, any number of times, and has at least one function. What the program can reach has to be there when it starts, or it ends before anything runs.'],
    [hasCLibraries, (c) => `Its functions belong to their file and are never public. There they work like any other, also as values${c.pipeOp === 'enabled' ? ' and after `|>`' : ''}. They have no type parameters, defaults or bodies. \`as "name"\` says what a function is called in C, if that is something else.`],
    [hasCLibraries, 'A `type` in a block is a pointer that only C can make. It can be compared with `==`, be a key, be sent and be stored. It has no order, and is no data that can be written. A public one can be named by other modules.'],
    [hasCLibraries, (c) => `These go over: I8 to I64 and U8 to U64, \`Int\` as 64 bits, \`Float\` as double, \`F32\` as float, \`Bool\` as bool, \`String\` as text with a 0 at its end${c.bytesType === 'own' ? ', `Bytes` as a pointer to them' : ''}, a \`type\` of a block, and new types around any of these. Nothing else does. \`F32\`${c.intSizes === 'sized' ? ' only has this name in a block, and is a Float everywhere else' : ' and the sizes only have these names in a block. Everywhere else they are Float and Int, and a number that does not fit is a crash'}.`],
    [hasCLibraries, (c) => `A pointer that can be NULL is written \`${printType(missing(T('Stream'), c), c)}\`. ${c.nullSafety === 'classic_null' ? '' : 'NULL from a function that does not say so is a crash. '}So is a text with a \`\\0\` in it, or one from C that is no UTF-8. A text that comes back is a copy, and what C has stays as it was.`],
    [hasCLibraries, (c) => { const out = (t) => printType(T('Out', t), c); return `\`${out(T('I32'))}\` is a parameter that C writes to. Nothing is given for it, and what is there afterwards comes back. \`${printType(T('InOut', T('I32')), c)}\` is also given.${c.bytesType === 'own' ? ` For \`${out(T('Bytes'))}\` a call says how many bytes there is room for, and all of them come back.` : ''} The result comes first and these follow in their order, as a tuple if it is more than one value. A pointer in there says that it can be NULL, and a text cannot stand in there, because nobody could say who frees it.`; }],
    [hasCLibraries, 'A call runs at once and is not interrupted. With `on other threads` one of up to 256 other threads does it, and with `on one thread` always the same one for this library, one call after the other. Only the task that calls waits then.'],
    [hasCLibraries, 'Functions that take any number of values at their end, like `printf`, are refused. Nobody can check whether the rest of a declaration is true, and a wrong one can take the whole program along.'],
    [(c) => hasCLibraries(c) && c.manifest !== 'none', 'A package can only have such blocks if the project lists its name in `calls_c`.'],
  ]],
  ['The library for services', [
    [hasServices, 'The modules are written in the language itself, as anybody could write them, on top of a few `extern` functions that ask the system. So their servers and types follow every rule here, and what they give away is in their signatures.'],
    [hasServices, 'A call that is the last thing a function does takes no more room, so a function can go on for ever by calling itself or another one like this. That does not hold while the function has something put off with `defer`.'],
    [hasServices, 'What comes from outside is never trusted. It can be wrong, and is an Err then, but it cannot crash the program, and it cannot make it take more than a fixed amount of memory for each connection.'],
    [hasServices, 'A web server takes 64 KB of headers and 100 of them. A body with more than 1 MB is given in pieces, and a route may take 60 seconds, without the time it waits for the body. A text over a WebSocket has at most 10 MB, and an answer from another server at most 100 MB.'],
    [hasServices, 'JSON and YAML can have 128 levels inside each other. More is an Err.'],
    [hasServices, 'A connection belongs to one server, and is closed when that server ends, however it ends.'],
    [hasServices, 'A message about a connection is only sent when the last one was dealt with, so whoever is slow makes the other side wait, and not the memory full.'],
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
  .map(([title, rules]) => ({ title, rules: rules.filter(([fits]) => fits(cfg)).map(([, text]) => spell(typeof text === 'function' ? text(cfg) : text, cfg)) }))
  .filter((g) => g.rules.length);

// ---- standard library -----------------------------------------------------
const WORDS = { List: 'list', Map: 'map', Function: 'function', String: 'text', Set: 'set', Char: 'character', Bytes: 'bytes', Decimal: 'decimal', Int: 'number', Float: 'number', Bool: 'condition', File: 'file', Result: 'result', Option: 'option', Tuple: 'pair' };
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
    groups.get(group).rows.push({ text, about: b.about });
  }
  return [...[...groups.values()].filter((g) => !own.some((m) => m.title === g.title)), ...own];
}
