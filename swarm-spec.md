# swarm Language Specification

Files end in `.swr`. Generated with PL Studio.

## 1. Core Identity

| Decision | Choice | What it means |
| --- | --- | --- |
| Primary paradigm | Functional-First | Expressions, composition and immutable data. |
| Execution model | Transpiled | Emits another language and borrows its ecosystem. TypeScript, Gleam. |
| Which language comes out | Go | Brings goroutines, a collector and a network library. Borgo |
| Target domain | General Purpose | Balanced defaults for most software. |

## 2. Syntax & Grammar

| Decision | Choice | What it means |
| --- | --- | --- |
| Block structure | Keyword blocks | Reads like prose, as in Ruby and Lua. |
| Statement terminator | Newline / optional | A line break ends the statement. |
| Line comments | # | Python, Ruby, shell. |
| Identifier convention | snake\_case | Python, Rust, C. |

## 3. Variables, Types & Values

| Decision | Choice | What it means |
| --- | --- | --- |
| Binding keyword | Implicit | The first assignment declares, as in Python. |
| Mutability | Purely immutable | No reassignment anywhere in the language. |
| Shadowing: a second value for a name | In the same block | Step by step a name can get a new value, but a loop or an if cannot hide one from outside. |
| A value nobody uses | A warning | The program still runs. This is how Rust and Elixir notice a name that was hidden by mistake. |
| Assignment operator | = | Universal, easy to confuse with ==. |
| Absence of a value | Option\<T\> | Some / None, unwrapped explicitly. |
| Typing discipline | Static | Checked before the program runs. |
| Type inference | Local | Signatures annotated, bodies inferred. |
| Annotation syntax | x: Int | Name first, type after a colon. |
| Type compatibility | Nominal | Types match by declared name. |
| Generics | List\[T\] | Unambiguous to parse. |
| What generic code may do with a value | What its signature asks for | T: Ord can be compared, T: Num can be added. Rust, Haskell, Swift. |
| Types for whole numbers | Int and fixed sizes | Also I8 to I64 and U8 to U64, for files, networks and C. Rust, Go, Swift. |
| When a whole number gets too big | The program stops | Int has 64 bits, and leaving that range is a crash. Swift. |
| Dividing whole numbers | Gives a whole number | Int stays Int, and the rest is dropped. C, Rust, Go. |
| Below zero, the rest is dropped | Towards zero | As if the sign was not there, so -7 % 2 is -1. C, Rust, Go, Java. |
| Int and Float in one calculation | Int becomes Float | Works without a word, but large numbers may lose digits. C, Java, Python. |
| Dividing a Float by zero | The program stops | The mistake shows where it happens. Python, Erlang. |
| Exact decimal numbers | A Decimal type | Slower than Float, and right to the last digit. C#, Swift, SQL. |
| Values inside text | Hash and braces | Ruby, Elixir. |
| Joining two texts or lists | a + b | The sign for adding does both. Java, Python, Rust. |
| What counts as one character | A Unicode code point | Simple and quick, but some emoji count as several. Python. |
| The type of one character | A short text | One type less to learn, and both quotes mean the same. Python, JavaScript, Gleam. |
| Looking into a text | As a list of characters | chars(...) makes the list, so nobody expects it to be free. Rust, Gleam, Elixir. |
| Raw bytes | A list of numbers | No new type. Every number is from 0 to 255. Go, Rust. |

## 4. Functions, Control Flow & Data

| Decision | Choice | What it means |
| --- | --- | --- |
| Function keyword | fn | Rust, Zig. |
| Different cases | One version per case | Versions have patterns for parameters and are tried from top to bottom. Elixir, Haskell. |
| Functions on one line | Like a block | The usual block, opened and closed on one line. Elixir, Python. |
| Functions without a name | x =\> … | A fat arrow. JavaScript, C#, Scala. |
| Return style | Last expression | The final expression is the result. |
| Return type notation | Type | Go. |
| Passing arguments | By position | One way to call a function. C, Go, Erlang. |
| Pipeline operator | \|\> enabled | Elixir, F#, Gleam. Steps read in order. |
| Branching | match | Exhaustive pattern matching, usable as an expression. |
| Between pattern and result | -\> | OCaml, Kotlin |
| Condition on a pattern | n when n \> 0 | A word of its own. Elixir, C#, OCaml. |
| First item and the rest | \[first \| rest\] | Elixir, Erlang, Prolog. |
| Further conditions | elsif | Reads almost like English. Ruby, Perl, Ada. |
| Choosing a value | if is an expression | One construct for both uses. Rust, Kotlin. |
| Leaving early | A plain if | Test for the bad case and return. |
| Main way to loop | for x in iter | Iterate any collection. |
| Ranges | 1..3 | Both ends count. Ruby, Kotlin. |
| Looping with an index | for i, x in items | The loop counts by itself. Go, Odin. |
| Building lists | map and filter | No extra syntax. |
| Endless loops | loop | Says it on purpose, and the compiler knows. Rust. |
| Leaving nested loops | break the inner loop | For more, move the loops into a function. C, Python. |
| Types with several fields | Types + Functions | Only data. Behaviour is in ordinary functions. Haskell, OCaml, Gleam. |
| A type with one shape | A struct | Tells one shape and several apart at first sight. Rust, Zig. |
| What such a shape can be | Only fields of its own | A type that exists goes inside, as one of the fields. Rust, Haskell, Gleam. |
| A new name for a type | Both | Two words, so everyone sees which is meant. Rust, Go, Kotlin. |
| Making a value, and taking it apart | By name | Like a call with named arguments. Kotlin, Swift, Gleam. |
| A variable with the name of the field | Is written once | Rust, JavaScript. |
| Fields a pattern leaves out | Shown with .. | Rust, Gleam. |
| Fields with a default value | In the declaration | A value can leave them out. Kotlin, Swift, Python, Elixir. |
| Changing one field | With | The old value comes first. C#, F#, OCaml. |
| Which of two values is smaller | Nobody knows | Sorting needs a function that says what counts. Go, Kotlin, Gleam. |
| Visibility | pub | Private unless marked pub. |
| Fields seen from another module | All of them | Whoever knows the type knows its fields. Elixir, C, TypeScript. |
| Writing a map | Braces | Familiar from JSON. Python, JavaScript. |
| Sets, where every value is there once | Not built in | A map does the same with an unused value. Go, C. |
| An index or key that does not exist | The program stops | items\[9\] is a mistake. get(items, 9) asks first. Rust, Go, Python. |

## 5. Memory, Errors & Concurrency

| Decision | Choice | What it means |
| --- | --- | --- |
| Memory management | Tracing GC | Automatic, with occasional pauses. |
| Closing files and connections | Defer | Says right after opening what runs when the function ends. Go, Zig, Swift. |
| Error handling | Result\<T, E\> + ? | Errors are values, propagated with ?. |
| A Result nobody looks at | Does not compile | Give it to \_ to ignore it on purpose. Zig, close to Rust. |
| Concurrency model | Actors | Isolated state, talking only through messages. |
| What an actor is | A server | State plus handlers; the loop is built in. This is GenServer as syntax. |
| Kinds of messages | call and cast | The server says which messages get a reply. GenServer. |
| Changing the state | Set the next state | The current state never changes while a message is handled. GenServer. |
| Answering a call | The result is the reply | A handler answers like a function returns. |
| How an actor is addressed | Name in a registry | Registries are global, and each holds its own names. Names are plain strings, so programs can build them. Elixir Registry. |
| Writing the address | users("user:1") | The registry turns a name into an address, so it always shows which actor is meant. |
| What can be sent to an actor | Only what it accepts | Every message, address and registry has a type, and receiving has to cover everything that can arrive. Gleam, Akka Typed. |
| Sending a message | Operators | ! sends and moves on, !? waits for the reply. Erlang, Scala. |
| How long a call waits | Five seconds | A single call can set its own limit. GenServer. |
| When a call gets no answer | The caller crashes too | Its own supervisor deals with it. GenServer. |
| A message to an actor that is gone | Disappears | The sender never knows, as on a network. Erlang, Akka. |
| Mailbox | Bounded | Holds 16 messages, then senders wait. |
| When an actor crashes | Its supervisor decides | Supervisors are part of the language: they start actors and know which ones to restart. Erlang, Elixir. |
| Words in a supervisor | one, on\_crash | Everyday words |
| Watching another actor | monitor and link | monitor hears that an actor ended. link makes two actors end together. Erlang, Elixir. |
| How a server hears it | As a message | Down is handled like any other message. Akka. |
| Data sent to another task | Handed over | The data moves without being copied, and is copied only if the sender still needs it. Programs cannot tell, because nothing ever changes. |
| How tasks share the processor | Everyone gets a turn | The compiler adds checks to loops and calls, so nobody can hog a core. Erlang, Go. |
| When main is done | The program ends | Whatever still runs is cut off. Go, Rust, C. |

## 6. Modules, Packages & Tooling

| Decision | Choice | What it means |
| --- | --- | --- |
| What is a module | Each file | The file name is the module name. Python, JavaScript. |
| What an import brings in | The module | Every use says where it comes from. Go, Elixir. |
| How imports find files | From the project root | The same path everywhere. Go, Rust. |
| Import cycles | Not allowed | Two modules cannot import each other. Go, Elm. |
| Where a program starts | In main | Outside functions there are only declarations and constants. C, Go, Rust. |
| Where dependencies are listed | TOML file | Easy to read and edit by hand. Rust, Python. |
| Where packages come from | Git repositories | No server to run. Names are repository URLs. |
| Which version is chosen | Newest compatible | Picks up fixes by itself. Needs a lockfile. Cargo, npm. |
| Lockfile | Written automatically | Records exact versions and checksums. |
| Where packages are stored | Inside the project | Easy to inspect, uses more disk. npm. |
| Command line | One command | Build, test and format in one install. Go, Cargo. |
| Tests | test blocks | A word of its own, and a sentence says what is tested. Zig, Elixir. |
| Where tests stand | In a tests folder | src holds only the program. Elixir, Gleam, Python. |
| Formatter | One style, no options | Ends style debates. gofmt, Black. |
| Editor support | Language server | Completion, errors and renames in every editor. |
| Documentation | Doc comments | A comment with one more sign goes into the manual and the editor. Rust, Gleam. |

## 7. Standard Library & Evolution

| Decision | Choice | What it means |
| --- | --- | --- |
| What comes with the language | Files and network too | Most programs need no packages. Go, Python. |
| Calling C | Declared with extern | Then a C function is called like any other. Rust, Zig. |
| Code that writes code | Not possible | Code does what it says. Go, Gleam. |
| When the language changes | Never breaks | Whatever compiles today always will. Go, C. |

### Basics

| Function | What it does |
| --- | --- |
| `print(A)` | Writes its arguments on one line, with spaces between them |
| `str(A) -> String` | Any value as text |
| `assert(Bool)` | Crashes if it is false |
| `assert_equal(A, A)` | Crashes if the values differ |
| `panic(A)` | Crashes with a message |

### Numbers

| Function | What it does |
| --- | --- |
| `to_float(Int) -> Float` | The same number with a decimal point |
| `to_int(Float) -> Int` | Drops everything after the decimal point |
| `round(Float) -> Int` | The nearest whole number |
| `sqrt(Float) -> Float` | The square root |
| `parse_int(String) -> Option[Int]` | The number a text spells, if it does |
| `abs(A) -> A` | A number without its sign |
| `min(A, A) -> A` | The smaller of two values |
| `max(A, A) -> A` | The larger of two values |
| `Decimal(String) -> Decimal` | An exact decimal number from a text like "1.10", or from a whole number |
| `U8(Int) -> U8` | The same number in another size. Crashes if it does not fit. There is one for every size |

### Lists

| Function | What it does |
| --- | --- |
| `length(List[A]) -> Int` | How many items there are. Also counts entries and characters |
| `is_empty(List[A]) -> Bool` | Whether there are no items, entries or characters |
| `enumerate(List[A]) -> List[(Int, A)]` | Pairs of a position and an item |
| `map(List[A], fn(A) B) -> List[B]` | Applies a function to every item |
| `filter(List[A], fn(A) Bool) -> List[A]` | Keeps the items for which the function is true |
| `reduce(List[A], B, fn(B, A) B) -> B` | Combines all items into one value, starting with the second argument |
| `for_each(List[A], fn(A))` | Calls a function for every item |
| `sum(List[A]) -> A` | All items added up |
| `sort(List[A]) -> List[A]` | From small to large. Equal items keep their order |
| `sort_by(List[A], fn(A) B) -> List[A]` | Sorts by what the function returns for each item |
| `reverse(List[A]) -> List[A]` | The other way round |
| `append(List[A], A) -> List[A]` | A new list with one more item |
| `contains(List[A], A) -> Bool` | Whether an item is in a list. Also finds a text in a text |

### Maps

| Function | What it does |
| --- | --- |
| `dict(List[(K, V)]) -> Map[K, V]` | A map made from a list of pairs |
| `get(Map[K, V], K) -> Option[V]` | The value at a key, if there is one. Works on lists with a position |
| `put(Map[K, V], K, V) -> Map[K, V]` | A new map with one entry added or replaced |
| `remove(Map[K, V], K) -> Map[K, V]` | A new map without this key |
| `has_key(Map[K, V], K) -> Bool` | Whether the key is there |
| `keys(Map[K, V]) -> List[K]` | All keys, in the order they were added |
| `values(Map[K, V]) -> List[V]` | All values, in the same order |

### Text

| Function | What it does |
| --- | --- |
| `join(List[A], String) -> String` | One text from a list, with a separator |
| `split(String, String) -> List[String]` | Cuts a text at every separator |
| `trim(String) -> String` | Without spaces at both ends |
| `replace(String, String, String) -> String` | Replaces every occurrence |
| `starts_with(String, String) -> Bool` | Whether a text begins with another |
| `upper(String) -> String` | In capital letters |
| `lower(String) -> String` | In small letters |
| `chars(String) -> List[String]` | The characters of a text as a list |

### Bytes

| Function | What it does |
| --- | --- |
| `bytes(String) -> List[U8]` | The bytes of a text in UTF-8 |
| `from_bytes(List[U8]) -> String` | The text in some bytes. Crashes if they are no text |

### Absence and errors

| Function | What it does |
| --- | --- |
| `is_some(Option[A]) -> Bool` | Whether there is a value |
| `is_ok(Result[A, B]) -> Bool` | Whether it worked |
| `unwrap(Option[A]) -> A` | The value inside. Crashes if there is none |
| `unwrap_or(Option[A], A) -> A` | The value inside, or another one |
| `unwrap_err(Result[A, B]) -> B` | The error inside. Crashes if there is none |
| `map_err(Result[A, B], fn(B) V) -> Result[A, V]` | Turns the error into another kind of error |
| `ok_or(Option[A], B) -> Result[A, B]` | The value as Ok, or this error if it is None |

### Tasks

| Function | What it does |
| --- | --- |
| `sleep(Int)` | Waits this many milliseconds, or forever with infinity |
| `infinity` | A time that never ends, wherever a number of milliseconds goes |
| `alive(Address[A]) -> Bool` | Whether an actor still runs |
| `registered(registry) -> List[Address[A]]` | The addresses in a registry |

### Network

| Function | What it does |
| --- | --- |
| `http_get(String) -> Response` | Fetches a page |

### Files

| Function | What it does |
| --- | --- |
| `open(String) -> Result[File, String]` | Opens a file |
| `read_all(File) -> String` | Everything in an open file |
| `read_line(File) -> Option[String]` | The next line, if there is one |
| `write_line(File, String)` | Adds a line at the end |
| `close(File)` | Closes a file |

## 8. Rules That Always Hold

These have one sensible answer, so the design does not ask. An implementation has to follow them all the same.

### Values and types

- `==` compares contents, never identity.
- Comparing two types that can never be equal does not compile.
- Only Int turns into Float or Decimal by itself, and they are compared by value. Every other conversion is written out, as in `to_int(x)` or `str(x)`.
- Int has 64 bits and a sign. Float is a 64-bit IEEE 754 number.
- I8 to I64 and U8 to U64 have exactly that many bits. A result that does not fit is a crash, and converting a number that does not fit is always one. They mix neither with Int nor with each other.
- Decimal keeps every digit, so 1.10 stays 1.10 and equals 1.1. Only a division that never ends is cut off, after 28 digits. It is made from a text or a whole number, never from a Float in passing.
- Dividing by zero is a crash.
- `%` takes the sign of the left side.
- Text is UTF-8 and never changes. Positions start at 0.
- A backslash before `#{` makes it ordinary text. Text over several lines stands between `"""` and loses its indentation.
- Maps keep the order in which keys were added, and are equal without it. Any value can be a key.
- A condition has to be Bool. Nothing else counts as true or false.
- Type parameters are found out from the arguments and never written in a call. `List[Int]` is not a `List[Float]`.

### Data types

- Fields that every variant has can be read directly. Others need a look at the variant first.
- Only numbers and texts have an order. Sorting anything else needs `sort_by`.
- A default value is worked out again for every value that needs it. It can use constants and functions, but not the other fields.
- Fields can be given in any order.
- What a message carries is given and taken apart in order, like the arguments of a function.
- A binding can take a value apart if its type has one shape. Several shapes need branches.
- A new type can do nothing its inner type can: no adding, no joining. `UserId(5)` makes one, and `.value` or a pattern takes it out. It costs nothing at run time.

### Names and order

- Functions and types can be used before the line that declares them. Variables cannot.
- A name can get a new value in the block it belongs to, also if it is a parameter. A block inside of that cannot use the name for something else.
- Parameters may stay unused, and so may names that start with `_`. `_` alone is a place for a value nobody needs.
- The versions of a function stand together and are tried from top to bottom. They differ in their patterns, never in their types.
- The types of a function with versions are written once, in a line above them. Modifiers like visibility go there too.
- Versions that miss a case do not compile, and neither does one that can never run.
- The same name with another number of parameters is a function of its own. Methods and messages always have one number.
- Handlers can have versions as well, one for each kind of content a message can have.
- A branch with a condition may not apply, so it covers nothing.
- `[first | rest]` takes a list apart in a pattern, and puts one together anywhere else.
- A function on one line holds one statement.
- A function without a name holds one value or a whole block. `return` leaves that function, and not the one around it.
- `?` leaves the function it stands in as well, with or without a name.
- A function without a name has no types written in it. They follow from the function it is given to.
- Arguments and operands are evaluated from left to right. `and` and `or` stop as soon as the answer is known.
- `&&`, `||` and `!` can be written for `and`, `or` and `not`. A formatter picks one.
- A new line ends a statement, except inside ( ) and [ ], after an operator or a comma, and before `|>` or `.`.
- Constants outside functions are computed before `main` runs, imported files first.
- Branches are tried from top to bottom, and the first that fits is taken.
- A `match` that misses a case does not compile.

### When something goes wrong

- A crash ends the actor it happens in. In `main` it ends the program with exit code 1.
- A crash cannot be caught. It is for mistakes in the program, and errors are for everything that can be expected.
- `?` works in functions that return a Result with the same kind of error, or an Option. `map_err` turns one error into another.
- Files are also closed when a function leaves early, fails or crashes.
- What was put off last runs first.

### Tasks and messages

- Messages from one actor to another arrive in the order they were sent. Between different senders there is no order.
- An actor handles one message at a time.
- A message is checked where it is sent: the actor has to accept it, with values of the right types. An actor whose kind is unknown can be compared and watched, but gets no messages.
- The handlers of a server are all it accepts, so no message arrives that nobody handles.
- A registry is a function from names to addresses, and works wherever a function does. `address.name` gives the name back. Two addresses are equal if registry and name are.
- A registry holds one kind of actor, so whatever `users` gives is of the type `Address[User]`.
- An actor that monitors others has to handle `Down`.
- After a restart an actor has its first state again. The message that crashed it is gone, and the others are still waiting.
- A mailbox holds 16 messages. Whoever sends to a full one waits.
- A call gives up after 5 seconds. The answer is dropped if it still comes.
- A supervisor starts its actors in the order they are listed, and stops them in reverse.
- It gives up after more than 3 restarts in 5 seconds, unless it says otherwise. An actor is always restarted, unless its line says otherwise.
- An address belongs to one actor at a time. Taking one that is in use is a crash.
- When every task waits for another one, the program stops and says so.
- `sleep(infinity)` never comes back. At the end of `main` it keeps a service running until somebody stops the program.
- `infinity` goes wherever a number of milliseconds goes, so it also takes the limit off a call. It is no number, so nothing can be calculated with it.

### Tests

- Every test runs in a program of its own, so none depends on what another one did. It fails if it crashes.
- A file with tests is a module of its own. It imports what it tests and sees only what is public.
- A test in any other file does not compile. Everything in `tests` is for tests only, and never becomes part of the program.

## 9. Design Notes

- **Note: An address can lead nowhere.** The checker knows the registries, but not who is in them. Whether "user:7" is there only shows when the message is sent.
- **Note: Full mailboxes can block each other.** Two servers that send to each other while both are full wait forever. The simulator reports it as a deadlock.
- **Note: A goroutine cannot be stopped from outside.** Whoever stops an actor has to wait until it is done with its message.
- **Note: Too deep a call ends everything.** A stack overflow in Go ends the whole program, and no supervisor can help. The output has to count how deep calls go.
- **Note: C goes through cgo.** Such calls are slower, and building for another system needs a C compiler for it.
- **Note: A service needs main to stay.** Everything stops when main is done, supervisors included. End main with sleep(infinity).
- **Note: C code does not take turns.** The compiler adds no checks to a C function, so a slow one holds its core. Run those on threads of their own.
- **Note: C does not know your memory rules.** A value that C holds on to has to be kept alive by hand.
- **Synergy: No message without a handler.** What an actor does not accept cannot be sent, and what it accepts has to be handled.
- **Synergy: One way to look at values.** Functions, branches and messages take values apart with the same patterns, and the compiler finds the case that is missing.
- **Synergy: The scheduler is already there.** Go gives everyone a turn, also in the middle of a loop.
- **Synergy: Nothing fails in silence.** Every failure is looked at, and files close whichever way a function ends.
- **Synergy: Reliable by construction.** Static types, Option and Result together make absent values and failures impossible to ignore.
- **Synergy: LL(1)-friendly generics.** List\[T\] parses with a single token of lookahead.
- **Synergy: Ids cannot be mixed up.** An order number where a user number belongs does not compile, and costs nothing at run time.
- **Synergy: Variants meet matching.** The compiler can point at every place that forgot a new shape.
- **Synergy: Services as a language feature.** State, requests, messages and recovery look the same in every server, and callers survive a restart.
- **Synergy: Let it crash.** Actors need no code for every failure: a supervisor starts them again, and whoever depends on them is told.
- **Synergy: Names outlive crashes.** An address leads to whoever holds the name now, so callers never have to look an actor up again.
- **Synergy: Nothing to set up.** Building, testing and formatting work the same in every project from the first day.
- **Synergy: No data races.** What one task reads, another cannot change at the same time.
- **Synergy: Data flows left to right.** Pipelines keep composed functions readable in the order they run.

## 10. Sample Code

`user_service.swr`

```swr
pub type User =
  | Admin(name: String, email: Option[String])
  | Member(name: String, email: Option[String])

# An absent email is None, never null
fn contact_line(user: User) String do
  match user.email do
    Some(email) -> email
    None -> "no email"
  end
end

fn find_user(id: Int) Result[User, String] do
  match id do
    1 -> Ok(Admin(name: "Ada", email: Some("ada@example.dev")))
    2 -> Ok(Member(name: "Linus", email: None))
    _ -> Err("user not found")
  end
end

# Errors are values, ? hands them to the caller
pub fn greet_user(id: Int, greeting: String) Result[String, String] do
  user = find_user(id)?
  contact = contact_line(user)
  message = "#{greeting}, #{user.name} <#{contact}>"
  Ok(message)
end

fn report(id: Int) do
  greeting = "Hello"
  match greet_user(id, greeting) do
    Ok(message) -> print(message)
    Err(reason) -> print("Error:", reason)
  end
end

fn main() do
  for id in 1..3 do
    report(id)
  end
end
```

`values.swr`

```swr
pub struct Item do
  name: String
  price: Int
end

## The name and price of an item, ready to print
fn price_tag(item: Item, sign: String) String do
  "#{item.name}: #{sign}#{item.price}"
end

fn larger[T: Ord](a: T, b: T) T do
  if a > b do
    a
  else
    b
  end
end

## What a file says. It is closed again in any case
fn read_note(path: String) Result[String, String] do
  file = open(path)?
  defer close(file)
  Ok(read_all(file))
end

fn main() do
  print("7 / 2 =", 7 / 2)
  print("-7 % 2 =", -7 % 2)
  print("0.1 + 0.2 =", Decimal("0.1") + Decimal("0.2"))
  hours = 3
  print("Pay:", hours * 12.5)
  print("One byte:", U8(250) + 5)
  greeting = "Zoë 👋🏽"
  print("Characters:", length(greeting), "First:", chars(greeting)[0])
  print("Joined:", "tea" + "pot")
  print("Bytes:", length(bytes("Noël")))
  stock = {"tea": 3, "jam": 0}
  print("Tea:", stock["tea"], "Milk:", has_key(stock, "milk"))
  tea = Item(name: "tea", price: 4)
  print(price_tag(tea, "$"))
  sale = tea with (price: 3)
  print(price_tag(sale, "€"))
  print("Larger:", larger(3, 5))
  print("Note:", read_note("notes.txt").unwrap_or("none"))
end
```

`data_types.swr`

```swr
## Another name for a type that exists
pub alias Seats = Int

## A type of its own: no other Int is a ticket number
pub newtype TicketId = Int

## One shape, with everything in it
pub struct Ticket do
  id: TicketId
  guest: String
  seats: Seats = 1
end

## A type by itself, and a part of the next one
pub struct Card do
  name: String
end

## Several shapes, and one of them has a whole Card in it
pub type Payment =
  | Cash
  | ByCard(card: Card)
  | Voucher(name: String, amount: Int)

fn describe(payment: Payment) String
fn describe(Cash), do: "cash"
fn describe(ByCard(card:)), do: card.name
fn describe(Voucher(name:, ..)), do: "voucher #{name}"

fn main() do
  first = Ticket(id: TicketId(7), guest: "Ada")
  print("Ticket:", first.id, first.guest, first.seats)
  same = Ticket(id: TicketId(7), guest: "Ada")
  print("Equal:", first == same)
  second = first with (seats: 4)
  print("Seats:", second.seats)
  print("Smaller:", same.seats < second.seats)
  Ticket(guest:, seats:, ..) = second
  print("Taken apart:", guest, seats)
  print("Paid with", describe(Cash))
  card = Card(name: "Visa")
  print("Paid with", describe(ByCard(card:)))
  print("Paid with", describe(Voucher(name: "TEA", amount: 5)))
end
```

`control_flow.swr`

```swr
fn grade(score: Int) String do
  if score < 0 do
    return "invalid"
  end
  if score >= 90 do
    "A"
  elsif score >= 75 do
    "B"
  else
    "C"
  end
end

## Nothing can be reassigned, so a function calls itself
fn doublings(size: Int, times: Int) Int do
  if size > 100 do
    times
  else
    doublings(size * 2, times + 1)
  end
end

## Returns to leave both loops at once
fn find_six() do
  for row in 1..3 do
    for col in 1..3 do
      if row * col == 6 do
        print("Found", row, col)
        return
      end
    end
  end
end

fn main() do
  print(grade(95), grade(60), grade(-1))
  names = ["Ada", "Linus"]
  for i, name in names do
    print(i, name)
  end
  even = 1..3 |> map(n => n * 2)
  print(even)
  times = doublings(3, 0)
  pace = if times > 9 do
    "slow"
  else
    "fast"
  end
  print(times, pace)
  find_six()
end
```

`health_check.swr`

```swr
registry checkers: HealthChecker

pub server HealthChecker do
  state watched: List[String] = []

  cast Watch(url: String) do
    next watched = append(watched, url)
  end

  call Report() List[String], do: watched |> map(check)
end

pub supervisor App do
  restart one
  child HealthChecker() as checkers("checker:1")
end

fn check(url: String) String do
  res = http_get(url)
  line = "#{url} #{res.status}"
  line
end

fn main() do
  spawn App()
  checker = checkers("checker:1")
  # Watch is sent and forgotten; Report waits for its reply
  checker ! Watch("/api/v1/health")
  checker ! Watch("/api/v1/ready")
  report = checker !? Report()
  for line in report do
    print(line)
  end
  # The program ends with main, so a service keeps main asleep
  sleep(infinity)
end
```

`crashes.swr`

```swr
registry counters: Counter

pub server Counter do
  state count: Int = 0

  cast Add(n: Int) do
    if n < 0 do
      panic("negative amount")
    end
    next count = count + n
  end

  call Total() Int, do: count
end

pub supervisor App do
  restart one
  child Counter() as counters("counter:1")
end

fn main() do
  spawn App()
  counter = counters("counter:1")
  monitor counter
  counter ! Add(5)
  print("Total", counter !? Total())
  counter ! Add(-1)
  # Whoever monitors an actor is told how it ended
  receive do
    Down(_, reason) -> print("Down:", reason)
  end
  # It started over with its first state
  print("Total", counter !? Total())
end
```

## 11. Starter EBNF Grammar

```ebnf
(* swarm grammar, ISO-style EBNF *)

(* Structure *)
program       = { import | declaration | test | binding , terminator } ;
import        = "import" , source , terminator ;
source        = string | identifier , { "." , identifier } ;
test          = "test" , string , block ;
block         = "do" , { statement } , "end"   (* value: last expression *) ;
statement     = simple , terminator | compound ;
terminator    = ";" | NEWLINE ;
simple        = defer | binding | return | leave | send | next | watch | "stop" |
                expression ;
compound      = if | match | loop | receive ;

(* Declarations *)
declaration   = function | extern | struct | variants | alias | newtype | server |
                supervisor | registry ;
visibility    = "pub" ;
signature     = [ visibility ] , "fn" , identifier , [ type_params ] , "(" , [ params ] ,
                ")" , [ type ] ;
function      = signature , body
                | [ signature , terminator ] , version , { version }   (* one name, one
                number of parameters *) ;
version       = [ visibility ] , "fn" , identifier , "(" , [ patterns ] , ")" , [
                condition ] , body ;
patterns      = pattern , { "," , pattern } ;
body          = block | "," , "do" , ":" , statement ;
extern        = "extern" , signature , terminator ;
type_params   = "[" , type_param , { "," , type_param } , "]" ;
type_param    = type_name , [ ":" , type_name , { "+" , type_name } ] ;
params        = param , { "," , param } ;
param         = typed_name | "self" ;
typed_name    = identifier , [ ":" , type ] ;
struct        = [ visibility ] , "struct" , type_name , [ type_params ] , "do" , {
                field_decl , ( "," | ";" | NEWLINE ) } , "end" ;
variants      = [ visibility ] , "type" , type_name , [ type_params ] , "=" , [ "|" ] ,
                variant , { "|" , variant } , terminator ;
variant       = type_name , [ fields ] ;
fields        = "(" , [ field_decl , { "," , field_decl } ] , ")" ;
field_decl    = typed_name , [ "=" , expression ] ;
alias         = [ visibility ] , "alias" , type_name , [ type_params ] , "=" , type ,
                terminator   (* the same type *) ;
newtype       = [ visibility ] , "newtype" , type_name , [ type_params ] , "=" , type ,
                terminator   (* a type of its own *) ;
server        = [ visibility ] , "server" , type_name , [ "(" , [ params ] , ")" ] , "do" ,
                { state } , { handler } , "end" ;
state         = "state" , typed_name , "=" , expression , terminator ;
handler       = accepts , body
                | [ accepts , terminator ] , answer , { answer }   (* one message *) ;
accepts       = "call" , type_name , [ "(" , [ params ] , ")" ] , [ type ]
                | "cast" , type_name , [ "(" , [ params ] , ")" ] ;
answer        = ( "call" | "cast" ) , type_name , [ "(" , [ patterns ] , ")" ] , [
                condition ] , body ;
supervisor    = [ visibility ] , "supervisor" , type_name , [ "(" , [ params ] , ")" ] ,
                "do" , { ( strategy | limit | child ) , terminator } , "end" ;
strategy      = "restart" , ( "one" | "all" | "rest" ) ;
limit         = "limit" , number , "per" , number   (* milliseconds *) ;
child         = "child" , postfix , [ "as" , address ] , [ "always" | "on_crash" |
                "never" ] ;
registry      = "registry" , typed_name , terminator ;
address       = or   (* registry(name), or anything else that gives an address *) ;
type          = type_name , [ "[" , type , { "," , type } , "]" ]
                | "(" , type , { "," , type } , ")"
                | "fn" , "(" , [ type , { "," , type } ] , ")" , [ type ]   (* a function
                *) ;

(* Statements *)
binding       = typed_name , { "," , identifier } , "=" , expression
                | pattern , "=" , expression   (* a value with one shape, taken apart *) ;
return        = "return" , [ expression , { "," , expression } ] ;
defer         = "defer" , expression ;
if            = "if" , expression , "do" , { statement } ,
                { "elsif" , expression , "do" , { statement } } ,
                [ "else" , { statement } ] , "end" ;
match         = "match" , expression , "do" , arm , { arm } , "end" ;
arm           = pattern , [ condition ] , "->" , ( block | simple ) , ( "," | ";" |
                NEWLINE ) ;
loop          = ( for | while | "loop" , block ) ;
for           = "for" , identifier , [ "," , identifier ] , "in" , expression , block ;
while         = "while" , expression , block ;
leave         = ( "break" | "continue" ) ;
send          = expression , "!" , expression , [ "after" , sum ] ;
next          = "next" , identifier , "=" , expression ;
watch         = ( "monitor" | "link" ) , expression ;
receive       = "receive" , "do" , arm , { arm } , [ "after" , expression , "->" , simple
                ] , "end" ;
field_pattern = identifier , ":" , [ pattern ] ;
pattern       = "_" | literal | identifier
                | type_name , [ "(" , pattern , { "," , pattern } , ")" ]
                | type_name , "(" , [ field_pattern , { "," , field_pattern } ] , [ [ ","
                ] , ".." ] , ")"
                | "(" , pattern , { "," , pattern } , ")"
                | "[" , [ pattern , { "," , pattern } , [ "|" , pattern ] ] , "]" ;
condition     = "when" , or ;

(* Expressions, loosest binding first *)
expression    = lambda | request , { "|>" , or } ;
request       = or , [ "!?" , or , [ "within" , sum ] ] ;
lambda        = ( identifier | "(" , [ identifier , { "," , identifier } ] , ")" ) , "=>" ,
                ( expression | block ) ;
or            = and , { ( "||" | "or" ) , and } ;
and           = equality , { ( "&&" | "and" ) , equality } ;
equality      = comparison , { ( "==" | "!=" ) , comparison } ;
comparison    = range , { ( "<" | ">" | "<=" | ">=" ) , range } ;
range         = sum , [ ".." , sum ] ;
sum           = product , { ( "+" | "-" ) , product } ;
product       = unary , { ( "*" | "/" | "%" ) , unary } ;
unary         = ( "-" | "!" | "not" ) , unary | postfix | "spawn" , unary , [ "as" ,
                address ] , [ "under" , unary ] ;
postfix       = primary , { arguments | update |  "[" , expression , "]" | "." ,
                identifier | "?" } ;
arguments     = "(" , [ argument , { "," , argument } ] , ")" ;
argument      = expression ;
update        = "with" , "(" , change , { "," , change } , ")" ;
primary       = literal | identifier | "self" | construct | list | map | "(" , expression ,
                { "," , expression } , ")" | if | match ;
construct     = type_name , [ "(" , [ field , { "," , field } ] , ")" ] ;
field         = identifier , ":" , [ expression ] ;
change        = identifier , ":" , expression ;
list          = "[" , [ expression , { "," , expression } , [ "|" , expression ] ] , "]" ;
map           = "{" , [ entry , { "," , entry } ] , "}" ;
entry         = expression , ":" , expression ;
literal       = number | string | boolean | "None" ;

(* Lexical *)
identifier    = ( letter | "_" ) , { letter | digit | "_" } ;
type_name     = uppercase , { letter | digit } ;
number        = digits , [ "." , digits ] , [ ( "e" | "E" ) , [ "+" | "-" ] , digits ]
                | "0x" , hex , { hex | "_" } | "0b" , bit , { bit | "_" } ;
digits        = digit , { digit | "_" } ;
string        = '"' , { character | hole } , '"' | "'" , { character } , "'"
                | '"""' , { character | newline | hole } , '"""'   (* loses its
                indentation *) ;
hole          = "#{" , expression , "}" ;
character     = any , except quotes and "\" | "\" , ( "n" | "t" | "r" | "0" | "u{" , hex ,
                { hex } , "}" | any ) ;
boolean       = "true" | "false" ;
comment       = "#" , { any } , newline ;
doc_comment   = "##" , { any } , newline   (* describes what follows *) ;
```

## 12. Scorecard & Recommended Stack

| Metric | Score |
| --- | --- |
| Runtime Performance | 67 / 100 |
| Type & Memory Safety | 100 / 100 |
| Developer Ergonomics | 100 / 100 |
| Beginner Friendliness | 60 / 100 |
| Compiler Build Complexity (lower is easier) | 91 / 100 |

Closest real-world cousins: Gleam (65%), Elixir (60%), F# (59%), OCaml (58%).

- **Front end:** Hand-written recursive descent + Pratt parser. Closing keywords make error recovery easy: resynchronize on end.
- **Semantics:** Bidirectional type checker. Check against annotations, synthesize the rest.
- **Backend:** Emit Go and call go build. Name the original file and line with //line, so errors lead there. Turn functions that end by calling themselves into loops, and count how deep the others go: a stack overflow ends the whole program.
- **Memory:** Left to Go. Its collector does the work. Values never change, so find a list that can grow without being copied every time.
- **Concurrency:** A goroutine and a channel with 16 places for every actor. Recover from a panic in the loop of the actor, so only that one ends and whoever watches it is told. A goroutine cannot be stopped from outside: look for a stop between two messages, and wherever it waits.
- **Packages:** PubGrub version solver. It explains conflicts in plain language. Cargo and uv use the same idea.
- **Tooling:** Language server on the compiler front end. Keep parsing after an error, so completion works in half-written code.

### Roadmap

1. **Lexer and parser** (Weeks 1–3). Turn the exported EBNF into a Pratt parser. Use the sample programs as golden tests.
2. **Semantics** (Weeks 4–9). Add a bidirectional type checker with exhaustiveness checking for match, and Result with ? propagation.
3. **Execution** (Weeks 8–16). Build a Go emitter. Prototype with a tree-walk evaluator first, so semantics settle before code generation.
4. **Runtime** (After that). Add servers with mailboxes, then supervisors, in a small Go library that every program uses. Call one small C library early, as it tests how values are laid out.
5. **Standard library** (Along the way). Start with text, lists and maps. Then files and the network, which people will expect from the first day.
6. **Modules and packages** (Before others use it). Resolve imports from the project root and fetch packages from Git. Write the lockfile from the first version on.
7. **Tooling** (Before 1.0). Ship a test runner, a formatter, a documentation generator and a language server, all behind one command.
